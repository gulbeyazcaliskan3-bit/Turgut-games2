/**
 * PRISMA SLICE — Game Configuration, Crystal Colors, Workshop & 25 Handcrafted Chambers
 * @module config
 */

import { makeRegularPolygon, makeStarPolygon, rectToPolygon } from './sliceMath.js';

export const ARENA_WIDTH = 900;
export const ARENA_HEIGHT = 640;
export const CHAMBER_BOUNDS = {
  leftWallX: 104,
  rightWallX: 796,
  wallThickness: 28,
  innerLeft: 118,
  innerRight: 782,
  ceilingY: 30,
  innerTop: 44,
  floorY: 582,
  innerBottom: 568,
  // Tightened camera framing for ~18-24% zoom-in across PC & 20:9 mobile screens
  viewX: 88,
  viewY: 16,
  viewWidth: 724,
  viewHeight: 580,
};
export const SPLIT_IMMUNITY_MS = 400; // 0.40s snappy separation immunity before matching shards detonate
export const AERIAL_IMPACT_SPEED = 0.56; // Fast mid-air collision threshold once 0.40s immunity ends
export const IMPACT_DETONATION_SPEED = 1.32; // Floor/settled resting pieces still require genuine impact speed
export const SMALL_SHARD_IMPACT_SPEED = 0.98; // Impact threshold for tiny settled shards (< 350 px^2)
export const FRESH_DROP_IMPACT_SPEED = 0.72; // Impact threshold when a newly falling shard strikes a settled piece
export const COMBO_WINDOW_MS = 2600;
export const BASE_SIM_SPEED = 0.84; // Slightly calmer, weightier real-time physics tempo
export const MAX_COMBO = 20;
export const TOTAL_LEVELS = 30;
export const MAX_STARS = TOTAL_LEVELS * 3;
export const ONE_SLICE_MASTER_BONUS_SCORE = 300;
export const ONE_SLICE_MASTER_DUST = 20;
export const SAVE_STORAGE_KEY = 'TURGUT_PRISMA_SAVE_V1';
export const INGAME_POWERUP_DUST_COST = 50;

export const CRYSTAL_COLORS = {
  amber: {
    id: 'amber',
    nameTr: 'Kehribar',
    nameEn: 'Amber',
    fill: 'rgba(245, 158, 11, 0.34)',
    core: 'rgba(253, 230, 138, 0.25)',
    stroke: '#FBBF24',
    glow: '#F59E0B',
    particle: '#FCD34D',
    glyph: 'diamond',
  },
  cyan: {
    id: 'cyan',
    nameTr: 'Safir',
    nameEn: 'Sapphire',
    fill: 'rgba(56, 189, 248, 0.34)',
    core: 'rgba(186, 230, 253, 0.24)',
    stroke: '#7DD3FC',
    glow: '#38BDF8',
    particle: '#BAE6FD',
    glyph: 'triangle',
  },
  emerald: {
    id: 'emerald',
    nameTr: 'Zümrüt',
    nameEn: 'Emerald',
    fill: 'rgba(16, 185, 129, 0.34)',
    core: 'rgba(167, 243, 208, 0.24)',
    stroke: '#34D399',
    glow: '#10B981',
    particle: '#6EE7B7',
    glyph: 'hexagon',
  },
  ruby: {
    id: 'ruby',
    nameTr: 'Yakut',
    nameEn: 'Ruby',
    fill: 'rgba(244, 63, 94, 0.34)',
    core: 'rgba(254, 205, 211, 0.24)',
    stroke: '#FB7185',
    glow: '#F43F5E',
    particle: '#FDA4AF',
    glyph: 'ring',
  },
  violet: {
    id: 'violet',
    nameTr: 'Ametist',
    nameEn: 'Amethyst',
    fill: 'rgba(167, 139, 250, 0.34)',
    core: 'rgba(221, 214, 254, 0.24)',
    stroke: '#C4B5FD',
    glow: '#A78BFA',
    particle: '#DDD6FE',
    glyph: 'cross',
  },
};

export const WORKSHOP_TRAILS = [
  {
    id: 'gold_standard',
    nameTr: 'Altın Lazer',
    nameEn: 'Solar Gold Beam',
    descTr: 'Turgut Games standart yüksek hassasiyetli altın lazer izi.',
    descEn: 'Turgut Games standard precision gold laser trail.',
    cost: 0,
    color: '#FBBF24',
    core: '#FEF3C7',
    swatch: 'linear-gradient(90deg, #B45309, #FBBF24, #FEF3C7)',
  },
  {
    id: 'azure_plasma',
    nameTr: 'Safir Plazma',
    nameEn: 'Azure Plasma',
    descTr: 'Soğuk mavi plazma kesim hattı ve ince kıvılcım izi.',
    descEn: 'Cryogenic blue plasma blade with crystalline sparks.',
    cost: 40,
    color: '#38BDF8',
    core: '#E0F2FE',
    swatch: 'linear-gradient(90deg, #0284C7, #38BDF8, #E0F2FE)',
  },
  {
    id: 'emerald_arc',
    nameTr: 'Zümrüt Kavis',
    nameEn: 'Emerald Arc',
    descTr: 'Yüksek frekanslı zümrüt optik kesici.',
    descEn: 'High-frequency emerald optical cutter.',
    cost: 75,
    color: '#10B981',
    core: '#D1FAE5',
    swatch: 'linear-gradient(90deg, #047857, #10B981, #D1FAE5)',
  },
  {
    id: 'ruby_forge',
    nameTr: 'Yakut Ocağı',
    nameEn: 'Crimson Forge',
    descTr: 'Kızıl termal ışın ve yoğun kor parçacıkları.',
    descEn: 'Thermal crimson beam with ember particles.',
    cost: 120,
    color: '#F43F5E',
    core: '#FFE4E6',
    swatch: 'linear-gradient(90deg, #BE123C, #F43F5E, #FFE4E6)',
  },
];

export const WORKSHOP_FINISHES = [
  {
    id: 'quartz',
    nameTr: 'Saf Kuvars',
    nameEn: 'Pure Quartz',
    descTr: 'Klasik yüksek berraklıklı yarı saydam cam doku.',
    descEn: 'Classic high-clarity translucent glass texture.',
    cost: 0,
    specularAlpha: 0.35,
    swatch: 'linear-gradient(135deg, rgba(248,250,252,0.3), rgba(56,189,248,0.2))',
  },
  {
    id: 'obsidian_edge',
    nameTr: 'Obsidyen Çerçeve',
    nameEn: 'Obsidian Bevel',
    descTr: 'Koyulaştırılmış iç kırılma çizgileri ve keskin kenar parlaması.',
    descEn: 'Deepened internal facet ribs with crisp rim sheen.',
    cost: 60,
    specularAlpha: 0.55,
    swatch: 'linear-gradient(135deg, rgba(15,23,42,0.85), rgba(245,158,11,0.45))',
  },
  {
    id: 'prism_royal',
    nameTr: 'Kraliyet Prizması',
    nameEn: 'Royal Facet',
    descTr: 'Altın mikron kaplamalı lüks çokgen yansıma yüzeyi.',
    descEn: 'Micro-gilded luxury polygonal reflection surface.',
    cost: 110,
    specularAlpha: 0.7,
    swatch: 'linear-gradient(135deg, rgba(251,191,36,0.45), rgba(167,139,250,0.35))',
  },
];

export const WORKSHOP_BLOCK_THEMES = [
  {
    id: 'crystal',
    nameTr: 'Saf Kristal',
    nameEn: 'Pure Crystal',
    descTr: 'Turgut Games klasik yarı saydam kristal prizma ve fırçalanmış çelik teması.',
    descEn: 'Turgut Games classic translucent crystal prism and brushed steel theme.',
    cost: 0,
    swatch: 'linear-gradient(135deg, #0F172A 0%, #38BDF8 45%, #F59E0B 100%)',
  },
  {
    id: 'fruit_edition',
    nameTr: 'Taze Meyve Koleksiyonu',
    nameEn: 'Fresh Fruit Edition',
    descTr: 'Dolgun karpuz, çilek, yeşil elma, limon, yaban mersini, ahşap kasa ve meyve suyu sıçrama efektleri.',
    descEn: 'Lush watermelon, strawberry, green apple, citrus, berry, wooden crates, and fruit juice splashes.',
    cost: 250,
    swatch: 'linear-gradient(135deg, #15803D 0%, #F43F5E 34%, #FACC15 68%, #4ADE80 100%)',
  },
];

export const FRUIT_THEME_PALETTES = {
  ruby: {
    fruitKind: 'watermelon',
    nameTr: 'Karpuz',
    nameEn: 'Watermelon',
    rindOuter: '#14532D',
    rindStripe: '#22C55E',
    pithColor: '#DCFCE7',
    fleshLight: '#FB7185',
    fleshMid: '#E11D48',
    fleshDeep: '#9F1239',
    seedColor: '#1C1917',
    juiceColor: '#F43F5E',
    juiceHighlight: '#FDA4AF',
  },
  violet: {
    fruitKind: 'strawberry',
    nameTr: 'Çilek',
    nameEn: 'Strawberry',
    rindOuter: '#9F1239',
    pithColor: '#FECDD3',
    fleshLight: '#FB7185',
    fleshMid: '#F43F5E',
    fleshDeep: '#BE123C',
    seedColor: '#FDE047',
    leafColor: '#22C55E',
    leafDark: '#15803D',
    juiceColor: '#FB7185',
    juiceHighlight: '#FFE4E6',
  },
  emerald: {
    fruitKind: 'apple',
    nameTr: 'Yeşil Elma',
    nameEn: 'Green Apple',
    rindOuter: '#15803D',
    rindStripe: '#4ADE80',
    pithColor: '#ECFCCB',
    fleshLight: '#FEFCE8',
    fleshMid: '#ECFCCB',
    fleshDeep: '#BEF264',
    seedColor: '#451A03',
    stemColor: '#78350F',
    leafColor: '#22C55E',
    juiceColor: '#84CC16',
    juiceHighlight: '#ECFCCB',
  },
  amber: {
    fruitKind: 'citrus',
    nameTr: 'Limon',
    nameEn: 'Citrus',
    rindOuter: '#CA8A04',
    rindStripe: '#FACC15',
    pithColor: '#FEF9C3',
    fleshLight: '#FEF08A',
    fleshMid: '#FACC15',
    fleshDeep: '#EA580C',
    seedColor: '#FEFCE8',
    juiceColor: '#FBBF24',
    juiceHighlight: '#FEF9C3',
  },
  cyan: {
    fruitKind: 'blueberry',
    nameTr: 'Yaban Mersini',
    nameEn: 'Frost Berry',
    rindOuter: '#1E3A8A',
    rindStripe: '#0284C7',
    pithColor: '#E0F2FE',
    fleshLight: '#7DD3FC',
    fleshMid: '#0284C7',
    fleshDeep: '#1E40AF',
    seedColor: '#BAE6FD',
    leafColor: '#34D399',
    leafDark: '#059669',
    juiceColor: '#38BDF8',
    juiceHighlight: '#E0F2FE',
  },
};

export const POWERUP_SHOP_COSTS = {
  quake: 25,
  chroma: 30,
  blade: 35,
};

export const CHAPTERS = [
  { id: 1, nameTr: '1. İlk Kırılma', nameEn: '1. First Refraction', range: [1, 5] },
  { id: 2, nameTr: '2. Çelik ve Buz', nameEn: '2. Steel & Frost', range: [6, 10] },
  { id: 3, nameTr: '3. Kinetik Yansıma', nameEn: '3. Kinetic Ricochet', range: [11, 15] },
  { id: 4, nameTr: '4. Boyut Kapıları', nameEn: '4. Dimensional Gates', range: [16, 20] },
  { id: 5, nameTr: '5. Büyük Ustalık', nameEn: '5. Grand Mastery', range: [21, 25] },
  { id: 6, nameTr: '6. Uzmanlık Zirvesi', nameEn: '6. Apex Gauntlet', range: [26, 30] },
];

// Helper builders for crisp level definitions
const hex = (x, y, r, color, pinned = true, rot = -Math.PI / 2, crystalType = 'normal') => ({
  color,
  pinned,
  crystalType,
  points: makeRegularPolygon(x, y, r, 6, rot),
});

const dia = (x, y, r, color, pinned = true, rot = 0, crystalType = 'normal') => ({
  color,
  pinned,
  crystalType,
  points: makeRegularPolygon(x, y, r, 4, rot),
});

const tri = (x, y, r, color, pinned = true, rot = -Math.PI / 2, crystalType = 'normal') => ({
  color,
  pinned,
  crystalType,
  points: makeRegularPolygon(x, y, r, 3, rot),
});

const pent = (x, y, r, color, pinned = true, rot = -Math.PI / 2, crystalType = 'normal') => ({
  color,
  pinned,
  crystalType,
  points: makeRegularPolygon(x, y, r, 5, rot),
});

const star = (x, y, rOut, rIn, pts, color, pinned = true, crystalType = 'normal') => ({
  color,
  pinned,
  crystalType,
  points: makeStarPolygon(x, y, rOut, rIn, pts),
});

const bar = (x, y, w, h, color, pinned = true, angle = 0, crystalType = 'normal') => ({
  color,
  pinned,
  crystalType,
  points: rectToPolygon(x, y, w, h, angle),
});

/**
 * 30 Handcrafted Chambers (Mathematically Audited for 100% Solvability)
 * Logical Arena: 900 x 640
 *
 * Block types:
 *  - steel:        { type: 'steel', x, y, w, h, angle? }
 *  - ice:          { type: 'ice', x, y, w, h, angle?, hp?, pinned?, containsColor? }
 *  - splitter:     { type: 'splitter', x, y, r, angle? }
 *  - bumper:       { type: 'bumper', x, y, r, power?, aimX? }
 *  - portal:       { type: 'portal', x, y, targetX, targetY, r, pairId, color }
 *  - wind:         { type: 'wind', x, y, w, h, fx, fy }
 *  - gravity_zone: { type: 'gravity_zone', x, y, w, h, mode: 'anti'|'hyper', fx? }
 *  - tint:         { type: 'tint', x, y, w, h, color }
 */
export const LEVELS = [
  // ================= CHAPTER 1: FIRST REFRACTION (1 - 5) =================
  {
    id: 1,
    chapter: 1,
    nameTr: 'Çift Prizma',
    nameEn: 'Twin Prism',
    blades: 3,
    starScores: [240, 460, 680],
    tutorialKey: 'tut_l1',
    basin: 'funnel',
    crystals: [
      hex(450, 185, 58, 'amber', true),
    ],
    blocks: [],
  },
  {
    id: 2,
    chapter: 1,
    nameTr: 'İkiz Aynalar',
    nameEn: 'Twin Mirrors',
    blades: 3,
    starScores: [650, 1150, 1650],
    basin: 'funnel',
    crystals: [
      dia(330, 155, 48, 'cyan', true),
      dia(570, 225, 48, 'cyan', true),
    ],
    blocks: [
      { type: 'steel', x: 320, y: 375, w: 175, h: 18, angle: 0.28 },
      { type: 'steel', x: 580, y: 375, w: 175, h: 18, angle: -0.28 },
      { type: 'steel', x: 450, y: 470, w: 72, h: 14, angle: 0 },
    ],
  },
  {
    id: 3,
    chapter: 1,
    nameTr: 'Üçlü Harmoni',
    nameEn: 'Triple Harmony',
    blades: 3,
    starScores: [900, 1650, 2400],
    basin: 'funnel',
    crystals: [
      hex(280, 150, 46, 'emerald', true),
      pent(450, 230, 50, 'amber', true, -Math.PI / 2, 'resonance'),
      hex(620, 150, 46, 'emerald', true),
    ],
    blocks: [
      { type: 'steel', x: 450, y: 385, w: 120, h: 16, angle: 0 },
    ],
  },
  {
    id: 4,
    chapter: 1,
    nameTr: 'Kule Dengesi',
    nameEn: 'Obelisk Balance',
    blades: 3,
    starScores: [850, 1380, 1750],
    basin: 'funnel',
    crystals: [
      bar(450, 145, 195, 46, 'ruby', true, 0),
      tri(300, 215, 44, 'cyan', true),
      tri(600, 215, 44, 'cyan', true),
    ],
    blocks: [
      { type: 'steel', x: 450, y: 325, w: 28, h: 130, angle: 0 },
      { type: 'steel', x: 255, y: 420, w: 120, h: 14, angle: 0.22 },
      { type: 'steel', x: 645, y: 420, w: 120, h: 14, angle: -0.22 },
    ],
  },
  {
    id: 5,
    chapter: 1,
    nameTr: 'Prizma Çağlayanı',
    nameEn: 'Prism Cascade',
    blades: 3,
    starScores: [1700, 3400, 5000],
    tutorialKey: 'tut_l5',
    basin: 'funnel',
    crystals: [
      hex(270, 155, 44, 'amber', true),
      hex(450, 195, 48, 'cyan', true, -Math.PI / 2, 'resonance'),
      hex(630, 155, 44, 'amber', true),
      bar(450, 295, 155, 40, 'cyan', true, 0),
    ],
    blocks: [
      { type: 'steel', x: 260, y: 390, w: 155, h: 16, angle: 0.25 },
      { type: 'steel', x: 640, y: 390, w: 155, h: 16, angle: -0.25 },
    ],
  },

  // ================= CHAPTER 2: STEEL & FROST (6 - 10) =================
  {
    id: 6,
    chapter: 2,
    nameTr: 'Çelik Siper',
    nameEn: 'Steel Bastion',
    blades: 3,
    starScores: [360, 460, 520],
    tutorialKey: 'tut_l6',
    basin: 'funnel',
    crystals: [
      hex(300, 175, 50, 'cyan', true),
      hex(600, 175, 50, 'cyan', true),
    ],
    blocks: [
      { type: 'steel', x: 450, y: 205, w: 26, h: 215, angle: 0 },
      { type: 'steel', x: 305, y: 405, w: 160, h: 16, angle: 0.3 },
      { type: 'steel', x: 595, y: 405, w: 160, h: 16, angle: -0.3 },
    ],
  },
  {
    id: 7,
    chapter: 2,
    nameTr: 'Buz Kalkanı',
    nameEn: 'Frost Shield',
    blades: 3,
    starScores: [850, 1380, 1880],
    tutorialKey: 'tut_l7',
    basin: 'funnel',
    crystals: [
      pent(450, 165, 56, 'amber', true),
      dia(450, 485, 42, 'amber', false),
    ],
    blocks: [
      { type: 'ice', x: 450, y: 340, w: 235, h: 26, angle: 0.05, hp: 2 },
      { type: 'steel', x: 255, y: 345, w: 115, h: 22, angle: 0.18 },
      { type: 'steel', x: 645, y: 345, w: 115, h: 22, angle: -0.18 },
    ],
  },
  {
    id: 8,
    chapter: 2,
    nameTr: 'Donmuş Hazne',
    nameEn: 'Frozen Vault',
    blades: 4,
    starScores: [700, 1000, 1280],
    tutorialKey: 'tut_l8',
    basin: 'funnel',
    crystals: [
      pent(450, 175, 48, 'emerald', true),
      pent(450, 445, 44, 'emerald', true),
    ],
    blocks: [
      { type: 'ice', x: 300, y: 185, w: 96, h: 72, angle: 0, hp: 2, pinned: true, containsColor: 'ruby' },
      { type: 'ice', x: 600, y: 185, w: 96, h: 72, angle: 0, hp: 2, pinned: true, containsColor: 'ruby' },
      { type: 'ice', x: 450, y: 360, w: 220, h: 24, angle: 0, hp: 2 },
    ],
  },
  {
    id: 9,
    chapter: 2,
    nameTr: 'Çelik Labirent',
    nameEn: 'Steel Zigzag',
    blades: 3,
    starScores: [980, 1650, 2250],
    basin: 'funnel',
    crystals: [
      dia(260, 150, 46, 'emerald', true),
      dia(640, 150, 46, 'amber', true),
      bar(450, 225, 135, 42, 'emerald', true, 0),
    ],
    blocks: [
      { type: 'steel', x: 300, y: 310, w: 220, h: 18, angle: 0.24 },
      { type: 'steel', x: 600, y: 375, w: 220, h: 18, angle: -0.24 },
      { type: 'ice', x: 450, y: 455, w: 165, h: 22, angle: 0, hp: 2 },
    ],
  },
  {
    id: 10,
    chapter: 2,
    nameTr: 'Kırılma Noktası',
    nameEn: 'Breaking Point',
    blades: 4,
    starScores: [2300, 5000, 7800],
    basin: 'funnel',
    crystals: [
      hex(250, 160, 44, 'cyan', true),
      hex(450, 155, 52, 'amber', true, -Math.PI / 2, 'resonance'),
      hex(650, 160, 44, 'cyan', true),
      dia(450, 315, 42, 'amber', false),
      tri(450, 485, 40, 'cyan', false),
    ],
    blocks: [
      { type: 'ice', x: 450, y: 370, w: 215, h: 24, angle: 0, hp: 2 },
      { type: 'steel', x: 250, y: 350, w: 145, h: 16, angle: 0.32 },
      { type: 'steel', x: 650, y: 350, w: 145, h: 16, angle: -0.32 },
    ],
  },

  // ================= CHAPTER 3: KINETIC RICOCHET (11 - 15) =================
  {
    id: 11,
    chapter: 3,
    nameTr: 'Altın Yükseltici',
    nameEn: 'Brass Repulsor',
    blades: 3,
    starScores: [420, 560, 670],
    tutorialKey: 'tut_l11',
    basin: 'flat',
    crystals: [
      hex(275, 165, 50, 'cyan', true),
      hex(625, 470, 46, 'cyan', false),
    ],
    blocks: [
      { type: 'steel', x: 450, y: 480, w: 24, h: 180, angle: 0 },
      { type: 'bumper', x: 275, y: 525, r: 34, power: 19, aimX: 625 },
    ],
  },
  {
    id: 12,
    chapter: 3,
    nameTr: 'Kama Prizması',
    nameEn: 'Splitting Wedge',
    blades: 3,
    starScores: [900, 1480, 1850],
    tutorialKey: 'tut_l12',
    basin: 'funnel',
    crystals: [
      bar(450, 155, 165, 52, 'ruby', true, 0),
      hex(280, 210, 46, 'amber', true),
      hex(620, 210, 46, 'amber', true),
    ],
    blocks: [
      { type: 'splitter', x: 450, y: 345, r: 28, angle: 0 },
      { type: 'steel', x: 270, y: 405, w: 145, h: 16, angle: 0.28 },
      { type: 'steel', x: 630, y: 405, w: 145, h: 16, angle: -0.28 },
    ],
  },
  {
    id: 13,
    chapter: 3,
    nameTr: 'Çift Sekme',
    nameEn: 'Double Ricochet',
    blades: 3,
    starScores: [900, 1280, 1620],
    basin: 'flat',
    crystals: [
      pent(235, 165, 46, 'emerald', true),
      pent(665, 165, 46, 'emerald', true),
      dia(450, 210, 48, 'violet', true),
    ],
    blocks: [
      { type: 'bumper', x: 235, y: 510, r: 30, power: 18, aimX: 450 },
      { type: 'bumper', x: 665, y: 510, r: 30, power: 18, aimX: 450 },
      { type: 'ice', x: 450, y: 380, w: 225, h: 24, angle: 0, hp: 2 },
    ],
  },
  {
    id: 14,
    chapter: 3,
    nameTr: 'Yıldız Yarığı',
    nameEn: 'Star Cleave',
    blades: 3,
    starScores: [1150, 2000, 2850],
    basin: 'funnel',
    crystals: [
      star(320, 155, 58, 28, 4, 'violet', true),
      star(580, 215, 58, 28, 4, 'violet', true),
      hex(450, 150, 46, 'amber', true, -Math.PI / 2, 'resonance'),
    ],
    blocks: [
      { type: 'splitter', x: 320, y: 350, r: 25, angle: 0 },
      { type: 'splitter', x: 580, y: 350, r: 25, angle: 0 },
      { type: 'steel', x: 450, y: 440, w: 120, h: 16, angle: 0 },
    ],
  },
  {
    id: 15,
    chapter: 3,
    nameTr: 'Kinetik Fırtına',
    nameEn: 'Kinetic Storm',
    blades: 4,
    starScores: [1280, 2250, 3050],
    basin: 'funnel',
    crystals: [
      bar(280, 155, 135, 40, 'cyan', true, 0.2),
      bar(620, 155, 135, 40, 'ruby', true, -0.2),
      hex(450, 180, 52, 'amber', true, -Math.PI / 2, 'resonance'),
      dia(450, 490, 42, 'ruby', false),
    ],
    blocks: [
      { type: 'bumper', x: 250, y: 470, r: 28, power: 17, aimX: 450 },
      { type: 'bumper', x: 650, y: 470, r: 28, power: 17, aimX: 450 },
      { type: 'ice', x: 450, y: 355, w: 185, h: 24, angle: 0, hp: 2 },
      { type: 'splitter', x: 450, y: 270, r: 22, angle: 0 },
    ],
  },

  // ================= CHAPTER 4: DIMENSIONAL GATES (16 - 20) =================
  {
    id: 16,
    chapter: 4,
    nameTr: 'Amber Geçidi',
    nameEn: 'Amber Aperture',
    blades: 3,
    starScores: [420, 540, 640],
    tutorialKey: 'tut_l16',
    basin: 'flat',
    crystals: [
      hex(265, 165, 52, 'amber', true),
      hex(635, 490, 46, 'amber', false),
    ],
    blocks: [
      { type: 'steel', x: 450, y: 360, w: 26, h: 410, angle: 0 },
      { type: 'portal', x: 265, y: 485, targetX: 635, targetY: 165, r: 34, pairId: 'P1', color: '#F59E0B' },
    ],
  },
  {
    id: 17,
    chapter: 4,
    nameTr: 'Yükselen Akım',
    nameEn: 'Rising Current',
    blades: 3,
    starScores: [760, 1300, 1800],
    tutorialKey: 'tut_l17',
    basin: 'flat',
    crystals: [
      pent(240, 175, 48, 'emerald', true),
      pent(660, 175, 48, 'emerald', true),
    ],
    blocks: [
      { type: 'steel', x: 450, y: 430, w: 24, h: 260, angle: 0 },
      { type: 'gravity_zone', x: 260, y: 395, w: 195, h: 200, mode: 'anti', fx: 0.0014 },
      { type: 'steel', x: 310, y: 525, w: 160, h: 16, angle: -0.25 },
    ],
  },
  {
    id: 18,
    chapter: 4,
    nameTr: 'Çapraz Işınlama',
    nameEn: 'Cross Warp',
    blades: 4,
    starScores: [1000, 1780, 2400],
    basin: 'funnel',
    crystals: [
      bar(250, 165, 140, 44, 'violet', true, 0),
      bar(650, 165, 140, 44, 'cyan', true, 0),
      dia(450, 480, 44, 'violet', false),
    ],
    blocks: [
      { type: 'portal', x: 240, y: 450, targetX: 590, targetY: 270, r: 30, pairId: 'P2', color: '#A78BFA' },
      { type: 'ice', x: 450, y: 390, w: 200, h: 24, angle: 0, hp: 2 },
      { type: 'steel', x: 340, y: 300, w: 22, h: 170, angle: 0 },
    ],
  },
  {
    id: 19,
    chapter: 4,
    nameTr: 'Rüzgar Tüneli',
    nameEn: 'Wind Corridor',
    blades: 3,
    starScores: [1350, 2400, 3400],
    basin: 'funnel',
    crystals: [
      star(240, 165, 54, 26, 5, 'ruby', true),
      hex(640, 165, 48, 'amber', true, -Math.PI / 2, 'resonance'),
      tri(450, 240, 44, 'ruby', true),
    ],
    blocks: [
      { type: 'wind', x: 310, y: 320, w: 240, h: 130, fx: 0.0028, fy: -0.0005 },
      { type: 'splitter', x: 560, y: 340, r: 26, angle: 0 },
      { type: 'steel', x: 250, y: 420, w: 150, h: 18, angle: 0.2 },
    ],
  },
  {
    id: 20,
    chapter: 4,
    nameTr: 'Üçlü Geçit',
    nameEn: 'Triple Conduit',
    blades: 4,
    starScores: [1100, 1950, 2800],
    basin: 'flat',
    crystals: [
      hex(230, 160, 46, 'cyan', true),
      hex(450, 160, 50, 'emerald', true, -Math.PI / 2, 'resonance'),
      hex(670, 160, 46, 'cyan', true),
    ],
    blocks: [
      { type: 'steel', x: 340, y: 350, w: 22, h: 420, angle: 0 },
      { type: 'steel', x: 560, y: 350, w: 22, h: 420, angle: 0 },
      { type: 'portal', x: 230, y: 350, targetX: 670, targetY: 250, r: 30, pairId: 'P3', color: '#38BDF8' },
      { type: 'bumper', x: 450, y: 525, r: 30, power: 16 },
    ],
  },

  // ================= CHAPTER 5: GRAND MASTERY (21 - 25) =================
  {
    id: 21,
    chapter: 5,
    nameTr: 'Spektrum Merceği',
    nameEn: 'Spectrum Lens',
    blades: 3,
    starScores: [420, 560, 680],
    tutorialKey: 'tut_l21',
    basin: 'funnel',
    crystals: [
      hex(300, 165, 50, 'amber', true),
      hex(600, 165, 50, 'cyan', true),
    ],
    blocks: [
      { type: 'tint', x: 300, y: 340, w: 155, h: 42, color: 'cyan' },
      { type: 'steel', x: 450, y: 245, w: 22, h: 175, angle: 0 },
    ],
  },
  {
    id: 22,
    chapter: 5,
    nameTr: 'Buzul Kırılması',
    nameEn: 'Glacial Fracture',
    blades: 4,
    starScores: [1100, 1880, 2600],
    basin: 'funnel',
    crystals: [
      star(280, 160, 54, 26, 4, 'emerald', true),
      star(620, 160, 54, 26, 4, 'ruby', true, 'resonance'),
      pent(450, 485, 44, 'emerald', false),
    ],
    blocks: [
      { type: 'tint', x: 620, y: 300, w: 145, h: 38, color: 'emerald' },
      { type: 'ice', x: 450, y: 395, w: 240, h: 24, angle: 0, hp: 2 },
      { type: 'gravity_zone', x: 265, y: 310, w: 150, h: 130, mode: 'hyper', fx: 0.0008 },
    ],
  },
  {
    id: 23,
    chapter: 5,
    nameTr: 'Dört Renk Senfonisi',
    nameEn: 'Four-Hue Symphony',
    blades: 4,
    starScores: [1200, 2100, 2900],
    basin: 'funnel',
    crystals: [
      hex(210, 150, 42, 'amber', true),
      dia(370, 215, 44, 'cyan', true, 0, 'resonance'),
      pent(530, 215, 42, 'emerald', true),
      bar(690, 150, 110, 40, 'ruby', true, 0),
    ],
    blocks: [
      { type: 'splitter', x: 370, y: 335, r: 22, angle: 0 },
      { type: 'splitter', x: 530, y: 335, r: 22, angle: 0 },
      { type: 'ice', x: 450, y: 425, w: 225, h: 22, angle: 0, hp: 2 },
      { type: 'bumper', x: 215, y: 480, r: 26, power: 16, aimX: 450 },
      { type: 'bumper', x: 685, y: 480, r: 26, power: 16, aimX: 450 },
    ],
  },
  {
    id: 24,
    chapter: 5,
    nameTr: 'Prizma Mimarisi',
    nameEn: 'Prism Architecture',
    blades: 4,
    starScores: [1500, 2600, 3800],
    basin: 'flat',
    crystals: [
      star(250, 155, 52, 24, 5, 'violet', true),
      bar(450, 155, 155, 42, 'violet', true, 0, 'resonance'),
      hex(650, 155, 46, 'cyan', true),
      dia(650, 485, 42, 'violet', false),
    ],
    blocks: [
      { type: 'steel', x: 450, y: 365, w: 24, h: 260, angle: 0 },
      { type: 'portal', x: 250, y: 465, targetX: 650, targetY: 265, r: 28, pairId: 'P4', color: '#A78BFA' },
      { type: 'tint', x: 650, y: 365, w: 140, h: 36, color: 'violet' },
      { type: 'ice', x: 250, y: 315, w: 150, h: 22, angle: 0, hp: 2 },
    ],
  },
  {
    id: 25,
    chapter: 5,
    nameTr: 'Turgut Apex',
    nameEn: 'The Apex Chamber',
    blades: 4,
    starScores: [1950, 3600, 5000],
    basin: 'funnel',
    crystals: [
      star(220, 155, 52, 25, 4, 'amber', true),
      hex(450, 145, 54, 'cyan', true, -Math.PI / 2, 'resonance'),
      star(680, 155, 52, 25, 4, 'emerald', true),
      bar(335, 255, 130, 38, 'ruby', true, 0.22),
      bar(565, 255, 130, 38, 'ruby', true, -0.22),
    ],
    blocks: [
      { type: 'splitter', x: 450, y: 295, r: 26, angle: 0 },
      { type: 'ice', x: 325, y: 390, w: 160, h: 22, angle: 0.14, hp: 2 },
      { type: 'ice', x: 575, y: 390, w: 160, h: 22, angle: -0.14, hp: 2 },
      { type: 'bumper', x: 220, y: 475, r: 26, power: 16, aimX: 450 },
      { type: 'bumper', x: 680, y: 475, r: 26, power: 16, aimX: 450 },
      { type: 'tint', x: 450, y: 430, w: 130, h: 34, color: 'cyan' },
    ],
  },

  // ================= CHAPTER 6: APEX GAUNTLET (26 - 30) =================
  {
    id: 26,
    chapter: 6,
    nameTr: 'Buzul Rezonansı',
    nameEn: 'Glacial Resonance',
    blades: 4,
    basin: 'funnel',
    starScores: [850, 1300, 1750],
    crystals: [
      hex(250, 160, 46, 'ruby', true),
      hex(450, 155, 52, 'cyan', true, -Math.PI / 2, 'resonance'),
      hex(650, 160, 46, 'ruby', true),
    ],
    blocks: [
      { type: 'ice', x: 450, y: 295, w: 108, h: 66, angle: 0, hp: 2, pinned: true, containsColor: 'ruby' },
      { type: 'steel', x: 295, y: 365, w: 145, h: 16, angle: 0.24 },
      { type: 'steel', x: 605, y: 365, w: 145, h: 16, angle: -0.24 },
      { type: 'bumper', x: 450, y: 505, r: 28, power: 16 },
    ],
  },
  {
    id: 27,
    chapter: 6,
    nameTr: 'Yerçekimi Köprüsü',
    nameEn: 'Gravity Bridge',
    blades: 4,
    basin: 'flat',
    starScores: [1200, 2200, 3200],
    crystals: [
      pent(235, 165, 48, 'emerald', true),
      bar(450, 155, 145, 40, 'emerald', true, 0, 'resonance'),
      pent(665, 165, 48, 'cyan', true),
    ],
    blocks: [
      { type: 'steel', x: 450, y: 410, w: 24, h: 275, angle: 0 },
      { type: 'gravity_zone', x: 255, y: 385, w: 190, h: 205, mode: 'anti', fx: 0.0016 },
      { type: 'gravity_zone', x: 650, y: 325, w: 170, h: 170, mode: 'hyper', fx: -0.0005 },
      { type: 'tint', x: 665, y: 255, w: 135, h: 36, color: 'emerald' },
      { type: 'steel', x: 295, y: 520, w: 165, h: 16, angle: -0.24 },
    ],
  },
  {
    id: 28,
    chapter: 6,
    nameTr: 'Kama Fırtınası',
    nameEn: 'Wedge Tempest',
    blades: 4,
    basin: 'funnel',
    starScores: [1400, 2400, 3400],
    crystals: [
      star(260, 155, 52, 24, 4, 'amber', true),
      hex(450, 215, 50, 'violet', true, -Math.PI / 2, 'resonance'),
      star(640, 155, 52, 24, 4, 'amber', true),
      dia(450, 485, 42, 'violet', false),
    ],
    blocks: [
      { type: 'splitter', x: 315, y: 325, r: 24, angle: 0 },
      { type: 'splitter', x: 585, y: 325, r: 24, angle: 0 },
      { type: 'wind', x: 450, y: 285, w: 230, h: 120, fx: 0.0022, fy: -0.0006 },
      { type: 'ice', x: 450, y: 405, w: 210, h: 22, angle: 0, hp: 2 },
      { type: 'bumper', x: 240, y: 495, r: 26, power: 16, aimX: 450 },
      { type: 'bumper', x: 660, y: 495, r: 26, power: 16, aimX: 450 },
    ],
  },
  {
    id: 29,
    chapter: 6,
    nameTr: 'Kuantum Prizma',
    nameEn: 'Quantum Matrix',
    blades: 5,
    basin: 'flat',
    starScores: [1200, 2200, 3100],
    crystals: [
      bar(230, 160, 130, 40, 'violet', true, 0),
      hex(450, 160, 50, 'cyan', true, -Math.PI / 2, 'resonance'),
      bar(670, 160, 130, 40, 'amber', true, 0),
    ],
    blocks: [
      { type: 'steel', x: 340, y: 345, w: 22, h: 410, angle: 0 },
      { type: 'steel', x: 560, y: 345, w: 22, h: 410, angle: 0 },
      { type: 'portal', x: 230, y: 475, targetX: 450, targetY: 255, r: 28, pairId: 'Q1', color: '#A78BFA' },
      { type: 'portal', x: 670, y: 475, targetX: 450, targetY: 255, r: 28, pairId: 'Q2', color: '#F59E0B' },
      { type: 'tint', x: 230, y: 325, w: 130, h: 36, color: 'cyan' },
      { type: 'tint', x: 670, y: 325, w: 130, h: 36, color: 'cyan' },
      { type: 'ice', x: 450, y: 390, w: 160, h: 22, angle: 0, hp: 2 },
      { type: 'bumper', x: 450, y: 525, r: 28, power: 17 },
    ],
  },
  {
    id: 30,
    chapter: 6,
    nameTr: 'Turgut Hisarı',
    nameEn: 'Turgut Citadel',
    blades: 5,
    basin: 'funnel',
    starScores: [1700, 3100, 4300],
    crystals: [
      star(215, 155, 52, 24, 5, 'amber', true),
      hex(450, 145, 54, 'cyan', true, -Math.PI / 2, 'resonance'),
      star(685, 155, 52, 24, 5, 'amber', true),
      bar(330, 245, 135, 38, 'emerald', true, 0.2),
      bar(570, 245, 135, 38, 'ruby', true, -0.2),
    ],
    blocks: [
      { type: 'splitter', x: 330, y: 345, r: 23, angle: 0 },
      { type: 'splitter', x: 570, y: 345, r: 23, angle: 0 },
      { type: 'ice', x: 450, y: 340, w: 100, h: 64, angle: 0, hp: 2, pinned: true, containsColor: 'cyan', containsType: 'resonance' },
      { type: 'wind', x: 450, y: 220, w: 200, h: 90, fx: 0.0018, fy: -0.0005 },
      { type: 'tint', x: 570, y: 420, w: 130, h: 34, color: 'emerald' },
      { type: 'bumper', x: 220, y: 485, r: 26, power: 17, aimX: 450 },
      { type: 'bumper', x: 680, y: 485, r: 26, power: 17, aimX: 450 },
    ],
  },
];
