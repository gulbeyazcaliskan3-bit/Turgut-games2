/**
 * PRISMA SLICE — Pure Web Audio API Procedural Synthesizer
 * Generates Turgut Games studio chord, metallic menu clicks, theme-aware crystal
 * glass resonance or Fruit Edition steel-blade juicy crunches & splashes, and
 * combo-escalating harmonic detonation notes. Zero external audio dependencies.
 * @module audioEngine
 */

const CRYSTAL_SCALE_HZ = [
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.0, // A5
  1046.5, // C6
  1174.66, // D6
  1318.51, // E6
  1567.98, // G6
  1760.0, // A6
  2093.0, // C7
];

const FRUIT_CHIME_SCALE_HZ = [
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.0, // A5
  1046.5, // C6
  1174.66, // D6
  1318.51, // E6
  1567.98, // G6
  1760.0, // A6
  2093.0, // C7
  2349.32, // D7
];

const FRUIT_SLICE_TIMBRE = {
  ruby: { thumpHz: 175, crunchHz: 1380, squishHz: 520 }, // Watermelon: hollow thump + crisp rind crunch
  violet: { thumpHz: 265, crunchHz: 1850, squishHz: 760 }, // Strawberry: bright tight berry crunch
  emerald: { thumpHz: 220, crunchHz: 2150, squishHz: 680 }, // Green Apple: crisp firm snap
  amber: { thumpHz: 245, crunchHz: 1580, squishHz: 840 }, // Citrus: wet juicy pulp zest
  cyan: { thumpHz: 295, crunchHz: 1980, squishHz: 910 }, // Frost Berry: snappy berry pop
};

const LOFI_CHORD_PROGRESSION = [
  { bass: 130.81, pad: [196.0, 246.94, 293.66, 329.63], chimes: [659.25, 783.99, 987.77, 1174.66, 783.99, 1046.5] }, // Cmaj9
  { bass: 110.0, pad: [164.81, 196.0, 246.94, 261.63], chimes: [523.25, 659.25, 783.99, 987.77, 880.0, 659.25] },   // Am9
  { bass: 87.31, pad: [130.81, 164.81, 196.0, 220.0], chimes: [880.0, 783.99, 659.25, 523.25, 587.33, 783.99] },    // Fmaj9
  { bass: 98.0, pad: [146.83, 246.94, 329.63, 440.0], chimes: [1174.66, 987.77, 783.99, 659.25, 880.0, 987.77] },   // G6/9
];

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.sfxGain = null;
    this.musicGain = null;
    this.musicFilter = null;
    this.compressor = null;
    this.noiseBuffer = null;
    this.masterVolume = 0.75;
    this.sfxVolume = 0.85;
    this.musicVolume = 0.55;
    this.musicEnabled = true;
    this.muted = false;
    this.ambientEnabled = true;
    this.ambientNodes = null;
    this.ambientCombo = 1;
    this.theme = 'crystal'; // 'crystal' | 'fruit_edition'
    this.lastClinkAtMs = 0;
    this.musicRunning = false;
    this._musicTimer = null;
    this._musicNextStepTime = 0;
    this._musicStep = 0;
  }

  ensureContext() {
    if (typeof window === 'undefined') return false;
    if (!this.ctx) {
      if (
        typeof navigator !== 'undefined' &&
        navigator.userActivation &&
        !navigator.userActivation.hasBeenActive &&
        !navigator.userActivation.isActive
      ) {
        return false;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.musicFilter = this.ctx.createBiquadFilter();
      this.musicFilter.type = 'lowpass';
      this.musicFilter.frequency.value = 1750;
      this.musicFilter.Q.value = 0.7;

      if (typeof this.ctx.createDynamicsCompressor === 'function') {
        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -14;
        this.compressor.knee.value = 18;
        this.compressor.ratio.value = 4;
        this.compressor.attack.value = 0.004;
        this.compressor.release.value = 0.14;
        this.sfxGain.connect(this.compressor);
        this.compressor.connect(this.masterGain);
      } else {
        this.sfxGain.connect(this.masterGain);
      }

      this.musicFilter.connect(this.musicGain);
      this.musicGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
      this._buildNoiseBuffer();
      this.applyVolumes();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (this.ambientEnabled && !this.ambientNodes) {
      this.startAmbient();
    }
    return true;
  }

  _buildNoiseBuffer() {
    if (!this.ctx) return;
    const len = Math.floor(this.ctx.sampleRate * 0.6);
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
  }

  setTheme(themeId) {
    const next = themeId === 'fruit_edition' ? 'fruit_edition' : 'crystal';
    if (this.theme === next) return;
    this.theme = next;
    if (this.ambientNodes && this.ctx) {
      const now = this.ctx.currentTime;
      if (next === 'fruit_edition') {
        this.ambientNodes.oscA.frequency.setTargetAtTime(73.42, now, 0.35); // D2 warm root
        this.ambientNodes.oscB.frequency.setTargetAtTime(110.0, now, 0.35); // A2 open fifth
        this.ambientNodes.oscC.frequency.setTargetAtTime(293.66, now, 0.35); // D4 sunlit shimmer
      } else {
        this.ambientNodes.oscA.frequency.setTargetAtTime(65.41, now, 0.35); // C2 slate sub
        this.ambientNodes.oscB.frequency.setTargetAtTime(98.0, now, 0.35); // G2 fifth
        this.ambientNodes.oscC.frequency.setTargetAtTime(196.0, now, 0.35); // G3 crystal
      }
      this.setAmbientIntensity(this.ambientCombo);
    }
  }

  setVolumes({ masterVolume, sfxVolume, musicVolume, musicEnabled, muted, ambientEnabled }) {
    if (typeof masterVolume === 'number') this.masterVolume = masterVolume;
    if (typeof sfxVolume === 'number') this.sfxVolume = sfxVolume;
    if (typeof musicVolume === 'number') this.musicVolume = musicVolume;
    if (typeof muted === 'boolean') this.muted = muted;
    if (typeof musicEnabled === 'boolean') {
      this.musicEnabled = musicEnabled;
      if (!musicEnabled) {
        this.stopMusic();
      } else if (this.ctx && !this.musicRunning && !this.muted) {
        this.startMusic();
      }
    }
    if (typeof ambientEnabled === 'boolean') {
      this.ambientEnabled = ambientEnabled;
      if (!ambientEnabled) {
        this.stopAmbient();
      } else if (this.ctx && !this.ambientNodes) {
        this.startAmbient();
      }
    }
    this.applyVolumes();
  }

  applyVolumes() {
    if (!this.ctx || !this.masterGain || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const effectiveMaster = this.muted ? 0 : this.masterVolume;
    this.masterGain.gain.setTargetAtTime(effectiveMaster, now, 0.03);
    this.sfxGain.gain.setTargetAtTime(this.sfxVolume, now, 0.02);
    if (this.musicGain) {
      const mLevel = this.musicEnabled && !this.muted ? this.musicVolume * 0.42 : 0;
      this.musicGain.gain.setTargetAtTime(mLevel, now, 0.08);
    }
    if (this.ambientNodes?.outGain) {
      const ambLevel = this.ambientEnabled ? 0.08 : 0;
      this.ambientNodes.outGain.gain.setTargetAtTime(ambLevel, now, 0.12);
    }
  }

  startMusic() {
    if (!this.musicEnabled || this.muted) return;
    if (!this.ensureContext() || !this.musicFilter || this.musicRunning) return;
    this.musicRunning = true;
    this._musicStep = 0;
    this._musicNextStepTime = this.ctx.currentTime + 0.06;
    this.applyVolumes();

    const stepDur = 30 / 82; // 82 BPM eighth-note (~0.3658s)
    const schedule = () => {
      if (!this.musicRunning || !this.ctx || !this.musicEnabled || this.muted) return;
      if (this.ctx.state === 'suspended') return;
      const horizon = this.ctx.currentTime + 0.25;
      while (this._musicNextStepTime < horizon) {
        this._scheduleMusicStep(this._musicNextStepTime, this._musicStep, stepDur);
        this._musicNextStepTime += stepDur;
        this._musicStep = (this._musicStep + 1) % 32;
      }
    };

    schedule();
    this._musicTimer = setInterval(schedule, 90);
  }

  stopMusic() {
    this.musicRunning = false;
    if (this._musicTimer) {
      clearInterval(this._musicTimer);
      this._musicTimer = null;
    }
    this.applyVolumes();
  }

  _scheduleMusicStep(t0, step, stepDur) {
    if (!this.ctx || !this.musicFilter) return;
    const barIdx = Math.floor(step / 8);
    const barStep = step % 8;
    const chord = LOFI_CHORD_PROGRESSION[barIdx];
    const barDur = stepDur * 8;

    // 1. Warm lo-fi Rhodes/crystal pad chord at downbeat of each bar
    if (barStep === 0) {
      const bassOsc = this.ctx.createOscillator();
      const bassGain = this.ctx.createGain();
      bassOsc.type = 'triangle';
      bassOsc.frequency.setValueAtTime(chord.bass, t0);
      bassGain.gain.setValueAtTime(0.0008, t0);
      bassGain.gain.linearRampToValueAtTime(0.16, t0 + 0.12);
      bassGain.gain.exponentialRampToValueAtTime(0.001, t0 + barDur * 0.96);
      bassOsc.connect(bassGain).connect(this.musicFilter);
      bassOsc.start(t0);
      bassOsc.stop(t0 + barDur);

      chord.pad.forEach((hz, idx) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = idx === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(hz, t0);
        gain.gain.setValueAtTime(0.0005, t0);
        gain.gain.linearRampToValueAtTime(0.052, t0 + 0.22);
        gain.gain.exponentialRampToValueAtTime(0.0008, t0 + barDur * 0.94);
        osc.connect(gain).connect(this.musicFilter);
        osc.start(t0);
        osc.stop(t0 + barDur);
      });
    }

    // 2. Pillowy lo-fi sub-pulse ("kalp/tok" beat) on beats 1 & 3 (barStep 0, 4)
    if (barStep === 0 || barStep === 4) {
      const kick = this.ctx.createOscillator();
      const kGain = this.ctx.createGain();
      kick.type = 'sine';
      kick.frequency.setValueAtTime(barStep === 0 ? 82 : 68, t0);
      kick.frequency.exponentialRampToValueAtTime(40, t0 + 0.11);
      kGain.gain.setValueAtTime(barStep === 0 ? 0.13 : 0.085, t0);
      kGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.13);
      kick.connect(kGain).connect(this.musicFilter);
      kick.start(t0);
      kick.stop(t0 + 0.15);
    }

    // 3. Crystalline Kalimba / Bell Chime arpeggio notes on gentle syncopated steps
    const chimeMap = { 0: 0, 2: 1, 3: 2, 5: 3, 6: 4, 7: 5 };
    if (barStep in chimeMap) {
      const noteIdx = chimeMap[barStep];
      const noteHz = chord.chimes[noteIdx % chord.chimes.length];
      const isFruit = this.theme === 'fruit_edition';
      const chimeOsc = this.ctx.createOscillator();
      const chimeGain = this.ctx.createGain();
      chimeOsc.type = 'sine';
      chimeOsc.frequency.setValueAtTime(noteHz, t0);
      chimeGain.gain.setValueAtTime(0.0008, t0);
      chimeGain.gain.linearRampToValueAtTime(0.085, t0 + 0.01);
      chimeGain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.72);
      chimeOsc.connect(chimeGain).connect(this.musicFilter);
      chimeOsc.start(t0);
      chimeOsc.stop(t0 + 0.76);

      // Gentle bell overtone shimmer (octave or woody marimba 3rd partial)
      const overOsc = this.ctx.createOscillator();
      const overGain = this.ctx.createGain();
      overOsc.type = 'sine';
      overOsc.frequency.setValueAtTime(noteHz * (isFruit ? 3.0 : 2.0), t0);
      overGain.gain.setValueAtTime(0.0005, t0);
      overGain.gain.linearRampToValueAtTime(isFruit ? 0.015 : 0.024, t0 + 0.006);
      overGain.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.28);
      overOsc.connect(overGain).connect(this.musicFilter);
      overOsc.start(t0);
      overOsc.stop(t0 + 0.3);
    }
  }

  /**
   * Starts subtle dark-slate crystalline or sunlit orchard ambient soundscape
   * that opens up in brightness as the player's combo escalates.
   */
  startAmbient() {
    if (!this.ctx || !this.masterGain || this.ambientNodes || !this.ambientEnabled) return;
    const now = this.ctx.currentTime;
    const isFruit = this.theme === 'fruit_edition';

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(isFruit ? 300 : 240, now);
    filter.Q.value = 1.2;

    const outGain = this.ctx.createGain();
    outGain.gain.setValueAtTime(0.0001, now);
    outGain.gain.linearRampToValueAtTime(0.095, now + 1.4);

    filter.connect(outGain).connect(this.masterGain);

    const oscA = this.ctx.createOscillator();
    oscA.type = 'sine';
    oscA.frequency.setValueAtTime(isFruit ? 73.42 : 65.41, now);

    const oscB = this.ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.setValueAtTime(isFruit ? 110.0 : 98.0, now);
    const gainB = this.ctx.createGain();
    gainB.gain.setValueAtTime(0.3, now);

    const oscC = this.ctx.createOscillator();
    oscC.type = 'sine';
    oscC.frequency.setValueAtTime(isFruit ? 293.66 : 196.0, now);
    const gainC = this.ctx.createGain();
    gainC.gain.setValueAtTime(0.08, now);

    const lfo = this.ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(0.14, now);
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.setValueAtTime(48, now);
    lfo.connect(lfoGain).connect(filter.frequency);

    oscA.connect(filter);
    oscB.connect(gainB).connect(filter);
    oscC.connect(gainC).connect(filter);

    oscA.start(now);
    oscB.start(now);
    oscC.start(now);
    lfo.start(now);

    this.ambientNodes = { oscA, oscB, oscC, lfo, filter, outGain, gainC };
    this.setAmbientIntensity(this.ambientCombo);
  }

  stopAmbient() {
    if (!this.ambientNodes || !this.ctx) return;
    const nodes = this.ambientNodes;
    this.ambientNodes = null;
    const now = this.ctx.currentTime;
    try {
      nodes.outGain.gain.setTargetAtTime(0.0001, now, 0.08);
      setTimeout(() => {
        try {
          nodes.oscA.stop();
          nodes.oscB.stop();
          nodes.oscC.stop();
          nodes.lfo.stop();
          nodes.outGain.disconnect();
        } catch {
          // Ignore already stopped oscillators
        }
      }, 280);
    } catch {
      // Ignore cleanup failures
    }
  }

  setAmbientIntensity(combo = 1) {
    this.ambientCombo = Math.max(1, combo);
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const norm = Math.min(1, (this.ambientCombo - 1) / 5);
    if (this.musicFilter) {
      const mBase = this.theme === 'fruit_edition' ? 1950 : 1650;
      this.musicFilter.frequency.setTargetAtTime(mBase + norm * 950, now, 0.3);
    }
    if (!this.ambientNodes) return;
    const baseCut = this.theme === 'fruit_edition' ? 300 : 240;
    const cutoff = baseCut + norm * 420;
    const shimmer = 0.08 + norm * 0.14;
    this.ambientNodes.filter.frequency.setTargetAtTime(cutoff, now, 0.25);
    this.ambientNodes.gainC.gain.setTargetAtTime(shimmer, now, 0.25);
  }

  /**
   * Turgut Games cinematic opening chord + crystalline shimmer.
   */
  playStudioIntro() {
    if (!this.ensureContext() || this.muted) return;
    const now = this.ctx.currentTime;

    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(65.41, now);
    sub.frequency.exponentialRampToValueAtTime(98.0, now + 1.2);
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.28, now + 0.35);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 1.9);
    sub.connect(subGain).connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 2.0);

    const freqs = [196.0, 293.66, 392.0, 587.33, 783.99];
    freqs.forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = idx % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(f, now + idx * 0.08);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.08);
      gain.gain.linearRampToValueAtTime(0.085, now + idx * 0.08 + 0.14);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 1.85);
      osc.connect(gain).connect(this.sfxGain);
      osc.start(now + idx * 0.08);
      osc.stop(now + 1.95);
    });
  }

  /**
   * Crisp brushed-metal + tactile low-mid "tok" menu button click.
   */
  playMenuClick() {
    if (!this.ensureContext() || this.muted) return;
    const now = this.ctx.currentTime;

    // Tactile wooden/ceramic "tok" punch
    const tok = this.ctx.createOscillator();
    const tokGain = this.ctx.createGain();
    tok.type = 'sine';
    tok.frequency.setValueAtTime(220, now);
    tok.frequency.exponentialRampToValueAtTime(92, now + 0.048);
    tokGain.gain.setValueAtTime(0.24, now);
    tokGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    tok.connect(tokGain).connect(this.sfxGain);
    tok.start(now);
    tok.stop(now + 0.06);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(460, now);
    osc.frequency.exponentialRampToValueAtTime(160, now + 0.055);
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(gain).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.07);

    const ping = this.ctx.createOscillator();
    const pingGain = this.ctx.createGain();
    ping.type = 'sine';
    ping.frequency.setValueAtTime(1560, now);
    pingGain.gain.setValueAtTime(0.055, now);
    pingGain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    ping.connect(pingGain).connect(this.sfxGain);
    ping.start(now);
    ping.stop(now + 0.05);
  }

  /**
   * Theme-aware Slice SFX:
   * - Crystal mode: crisp tactile "tok" impact + laser glass refraction sweep.
   * - Fruit Edition: sharp steel blade swoosh + crisp fibrous crunch ("kıtır") + wet juicy slice.
   */
  playSlice(count = 1, fruitColors = []) {
    if (!this.ensureContext() || this.muted) return;

    if (this.theme === 'fruit_edition') {
      this._playFruitJuicySlice(count, fruitColors);
      return;
    }

    const now = this.ctx.currentTime;

    // Weighty tactile cleave transient ("tok")
    const tok = this.ctx.createOscillator();
    const tokGain = this.ctx.createGain();
    tok.type = 'sine';
    tok.frequency.setValueAtTime(185 + Math.min(3, count) * 20, now);
    tok.frequency.exponentialRampToValueAtTime(72, now + 0.065);
    tokGain.gain.setValueAtTime(0.22, now);
    tokGain.gain.exponentialRampToValueAtTime(0.001, now + 0.072);
    tok.connect(tokGain).connect(this.sfxGain);
    tok.start(now);
    tok.stop(now + 0.08);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    const startHz = 950 + count * 140;
    osc.frequency.setValueAtTime(startHz, now);
    osc.frequency.exponentialRampToValueAtTime(2400, now + 0.09);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1900, now);
    filter.Q.value = 3.5;

    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

    osc.connect(filter).connect(gain).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  /**
   * Procedural Fruit Edition Steel Blade + Crisp Juicy Crunch ("Kıtır Dilimleme").
   */
  _playFruitJuicySlice(count = 1, fruitColors = []) {
    const now = this.ctx.currentTime;
    if (!this.noiseBuffer) this._buildNoiseBuffer();

    const primaryColor = fruitColors && fruitColors.length > 0 ? fruitColors[0] : 'ruby';
    const profile = FRUIT_SLICE_TIMBRE[primaryColor] || FRUIT_SLICE_TIMBRE.ruby;

    // 1. Sharp Steel Blade Swoosh (high-Q sweeping air whistle + brief steel edge shimmer)
    const swooshSrc = this.ctx.createBufferSource();
    swooshSrc.buffer = this.noiseBuffer;
    const swooshBp = this.ctx.createBiquadFilter();
    swooshBp.type = 'bandpass';
    swooshBp.Q.value = 4.2;
    swooshBp.frequency.setValueAtTime(1450, now);
    swooshBp.frequency.exponentialRampToValueAtTime(4200, now + 0.075);

    const swooshGain = this.ctx.createGain();
    swooshGain.gain.setValueAtTime(0.001, now);
    swooshGain.gain.linearRampToValueAtTime(0.24, now + 0.012);
    swooshGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    swooshSrc.connect(swooshBp).connect(swooshGain).connect(this.sfxGain);
    swooshSrc.start(now);
    swooshSrc.stop(now + 0.105);

    // Subtle gleaming steel edge transient
    const edgeOsc = this.ctx.createOscillator();
    const edgeGain = this.ctx.createGain();
    edgeOsc.type = 'triangle';
    edgeOsc.frequency.setValueAtTime(2400 + Math.min(3, count) * 220, now);
    edgeOsc.frequency.exponentialRampToValueAtTime(4400, now + 0.045);
    edgeGain.gain.setValueAtTime(0.06, now);
    edgeGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.055);
    edgeOsc.connect(edgeGain).connect(this.sfxGain);
    edgeOsc.start(now);
    edgeOsc.stop(now + 0.06);

    // 2. Crisp Fibrous Fruit Crunch & Rind Snap ("kıtır" transient per cut layer)
    const hits = Math.min(3, Math.max(1, count));
    for (let i = 0; i < hits; i++) {
      const t0 = now + 0.018 + i * 0.026;
      const colKey = fruitColors[i % Math.max(1, fruitColors.length)] || primaryColor;
      const fp = FRUIT_SLICE_TIMBRE[colKey] || profile;

      // Body thump (watermelon / crisp apple density)
      const thump = this.ctx.createOscillator();
      const thumpGain = this.ctx.createGain();
      thump.type = 'sine';
      thump.frequency.setValueAtTime(fp.thumpHz, t0);
      thump.frequency.exponentialRampToValueAtTime(fp.thumpHz * 0.42, t0 + 0.065);
      thumpGain.gain.setValueAtTime(0.22 / (1 + i * 0.35), t0);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.07);
      thump.connect(thumpGain).connect(this.sfxGain);
      thump.start(t0);
      thump.stop(t0 + 0.075);

      // Fibrous crisp "kıtır" noise burst
      const crunchSrc = this.ctx.createBufferSource();
      crunchSrc.buffer = this.noiseBuffer;
      const crunchBp = this.ctx.createBiquadFilter();
      crunchBp.type = 'bandpass';
      crunchBp.frequency.setValueAtTime(fp.crunchHz, t0);
      crunchBp.frequency.exponentialRampToValueAtTime(fp.crunchHz * 0.58, t0 + 0.07);
      crunchBp.Q.value = 1.9;
      const crunchGain = this.ctx.createGain();
      crunchGain.gain.setValueAtTime(0.26 / (1 + i * 0.35), t0);
      crunchGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.078);
      crunchSrc.connect(crunchBp).connect(crunchGain).connect(this.sfxGain);
      crunchSrc.start(t0, i * 0.08);
      crunchSrc.stop(t0 + 0.085);

      // Wet juicy squelch & tiny juice trickle
      const squish = this.ctx.createOscillator();
      const squishGain = this.ctx.createGain();
      squish.type = 'sine';
      squish.frequency.setValueAtTime(fp.squishHz, t0 + 0.012);
      squish.frequency.exponentialRampToValueAtTime(fp.squishHz * 1.55, t0 + 0.055);
      squishGain.gain.setValueAtTime(0.085 / (1 + i * 0.3), t0 + 0.012);
      squishGain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.068);
      squish.connect(squishGain).connect(this.sfxGain);
      squish.start(t0 + 0.012);
      squish.stop(t0 + 0.072);
    }
  }

  /**
   * Combo-escalating detonation SFX:
   * - Crystal mode: bell overtone chime + high-pass glass crackle.
   * - Fruit Edition: refreshing juice splash + bubble droplet pops + rising harmonic marimba chime.
   */
  playCrystalShatter(combo = 1, color = 'ruby') {
    if (!this.ensureContext() || this.muted) return;

    if (this.theme === 'fruit_edition') {
      this._playFruitJuiceSplashCombo(combo, color);
      return;
    }

    const now = this.ctx.currentTime;
    const clampedIdx = Math.max(0, combo - 1);
    const noteIdx = Math.min(CRYSTAL_SCALE_HZ.length - 1, clampedIdx);
    const extraOctave = clampedIdx >= CRYSTAL_SCALE_HZ.length ? 1.25 : 1;
    const baseHz = CRYSTAL_SCALE_HZ[noteIdx] * extraOctave;

    [1, 1.5, 2.02].forEach((mult, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = idx === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(baseHz * mult, now);
      const amp = idx === 0 ? 0.22 : idx === 1 ? 0.1 : 0.05;
      const dur = idx === 0 ? 0.42 : 0.26;
      gain.gain.setValueAtTime(amp, now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);
      osc.connect(gain).connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    });

    if (!this.noiseBuffer) this._buildNoiseBuffer();
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2800;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.18, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    noise.connect(hp).connect(nGain).connect(this.sfxGain);
    noise.start(now);
    noise.stop(now + 0.085);
  }

  /**
   * Refreshing fruit pulp burst, liquid splash spray, bubble pops, and combo-rising harmonic chime.
   */
  _playFruitJuiceSplashCombo(combo = 1, color = 'ruby') {
    const now = this.ctx.currentTime;
    if (!this.noiseBuffer) this._buildNoiseBuffer();
    const fp = FRUIT_SLICE_TIMBRE[color] || FRUIT_SLICE_TIMBRE.ruby;

    // 1. Plump fruit burst low thud
    const popBass = this.ctx.createOscillator();
    const popGain = this.ctx.createGain();
    popBass.type = 'sine';
    popBass.frequency.setValueAtTime(fp.thumpHz * 0.95, now);
    popBass.frequency.exponentialRampToValueAtTime(58, now + 0.13);
    popGain.gain.setValueAtTime(0.28, now);
    popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    popBass.connect(popGain).connect(this.sfxGain);
    popBass.start(now);
    popBass.stop(now + 0.15);

    // 2. Refreshing liquid juice splatter wash
    const splashSrc = this.ctx.createBufferSource();
    splashSrc.buffer = this.noiseBuffer;
    const splashFilter = this.ctx.createBiquadFilter();
    splashFilter.type = 'bandpass';
    splashFilter.frequency.setValueAtTime(2300, now);
    splashFilter.frequency.exponentialRampToValueAtTime(640, now + 0.22);
    splashFilter.Q.value = 1.45;
    const splashGain = this.ctx.createGain();
    splashGain.gain.setValueAtTime(0.25, now);
    splashGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    splashSrc.connect(splashFilter).connect(splashGain).connect(this.sfxGain);
    splashSrc.start(now);
    splashSrc.stop(now + 0.25);

    // 3. Sparkling liquid droplet bubble pops
    [0.015, 0.048, 0.088].forEach((offset, idx) => {
      const t0 = now + offset;
      const drop = this.ctx.createOscillator();
      const dropGain = this.ctx.createGain();
      drop.type = 'sine';
      const baseDrop = 620 + idx * 210 + Math.min(4, combo) * 65;
      drop.frequency.setValueAtTime(baseDrop, t0);
      drop.frequency.exponentialRampToValueAtTime(baseDrop * 1.95, t0 + 0.05);
      dropGain.gain.setValueAtTime(0.09, t0);
      dropGain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.058);
      drop.connect(dropGain).connect(this.sfxGain);
      drop.start(t0);
      drop.stop(t0 + 0.062);
    });

    // 4. Combo-escalating bright marimba harmonic chord
    const clampedIdx = Math.max(0, combo - 1);
    const noteIdx = Math.min(FRUIT_CHIME_SCALE_HZ.length - 1, clampedIdx);
    const extraOctave = clampedIdx >= FRUIT_CHIME_SCALE_HZ.length ? 1.25 : 1;
    const baseHz = FRUIT_CHIME_SCALE_HZ[noteIdx] * extraOctave;
    [1, 1.5, 2].forEach((mult, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(baseHz * mult, now);
      const amp = idx === 0 ? 0.19 : idx === 1 ? 0.08 : 0.045;
      const dur = idx === 0 ? 0.34 : 0.2;
      gain.gain.setValueAtTime(amp, now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);
      osc.connect(gain).connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    });
  }

  playSteelClang() {
    if (!this.ensureContext() || this.muted) return;
    const now = this.ctx.currentTime;

    if (this.theme === 'fruit_edition') {
      // Solid wooden crate hollow knock
      [195, 315, 470].forEach((hz, i) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(hz, now);
        osc.frequency.exponentialRampToValueAtTime(hz * 0.72, now + 0.085);
        gain.gain.setValueAtTime(0.14 / (i + 1), now);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.1);
        osc.connect(gain).connect(this.sfxGain);
        osc.start(now);
        osc.stop(now + 0.11);
      });
      return;
    }

    [320, 485, 790].forEach((hz, i) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(hz, now);
      gain.gain.setValueAtTime(0.055 / (i + 1), now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.14);
      osc.connect(gain).connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.16);
    });
  }

  playIceBreak(shattered = false) {
    if (!this.ensureContext() || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(shattered ? 1850 : 1200, now);
    osc.frequency.exponentialRampToValueAtTime(shattered ? 620 : 880, now + 0.14);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  playBumper() {
    if (!this.ensureContext() || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.12);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  playPortalWarp() {
    if (!this.ensureContext() || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(360, now);
    osc.frequency.exponentialRampToValueAtTime(1120, now + 0.18);
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  playQuake() {
    if (!this.ensureContext() || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(88, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.38);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 180;
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    osc.connect(lp).connect(gain).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.44);
  }

  /**
   * Harmonic golden shockwave pulse emitted by Resonance Crystals.
   */
  playResonancePulse() {
    if (!this.ensureContext() || this.muted) return;
    const now = this.ctx.currentTime;
    [392.0, 587.33, 783.99, 1174.66].forEach((hz, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(hz, now);
      osc.frequency.exponentialRampToValueAtTime(hz * 1.03, now + 0.36);
      const amp = 0.14 / (idx + 1);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(amp, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.42);
      osc.connect(gain).connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.45);
    });
  }

  /**
   * Crisp airy harmonic chime when slicing moving airborne targets.
   */
  playAirSlice() {
    if (!this.ensureContext() || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = this.theme === 'fruit_edition' ? [1174.66, 1567.98, 2093.0] : [1318.51, 1760.0];
    notes.forEach((hz, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      const t0 = now + idx * 0.042;
      osc.frequency.setValueAtTime(hz, t0);
      gain.gain.setValueAtTime(0.1, t0);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.2);
      osc.connect(gain).connect(this.sfxGain);
      osc.start(t0);
      osc.stop(t0 + 0.22);
    });
  }

  /**
   * Subtle throttled bounce feedback:
   * - Crystal mode: crisp high glassy clink.
   * - Fruit Edition: soft plump fruit bounce thump.
   */
  playCrystalClink(speed = 3) {
    if (!this.ensureContext() || this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastClinkAtMs < 85) return;
    this.lastClinkAtMs = nowMs;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    if (this.theme === 'fruit_edition') {
      osc.type = 'sine';
      const startPitch = Math.min(260, 145 + speed * 14);
      osc.frequency.setValueAtTime(startPitch, now);
      osc.frequency.exponentialRampToValueAtTime(72, now + 0.065);
      const amp = Math.min(0.12, 0.035 + speed * 0.011);
      gain.gain.setValueAtTime(amp, now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.072);
      osc.connect(gain).connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.08);
      return;
    }

    osc.type = 'sine';
    const pitch = Math.min(2600, 1280 + speed * 95);
    osc.frequency.setValueAtTime(pitch, now);
    const amp = Math.min(0.09, 0.025 + speed * 0.007);
    gain.gain.setValueAtTime(amp, now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.065);
    osc.connect(gain).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.075);

    // Tactile jelly block body knock
    const bodyTok = this.ctx.createOscillator();
    const bodyGain = this.ctx.createGain();
    bodyTok.type = 'sine';
    bodyTok.frequency.setValueAtTime(Math.min(310, 180 + speed * 12), now);
    bodyTok.frequency.exponentialRampToValueAtTime(98, now + 0.05);
    bodyGain.gain.setValueAtTime(Math.min(0.11, 0.03 + speed * 0.01), now);
    bodyGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.058);
    bodyTok.connect(bodyGain).connect(this.sfxGain);
    bodyTok.start(now);
    bodyTok.stop(now + 0.065);
  }

  playDustPurchase() {
    if (!this.ensureContext() || this.muted) return;
    const now = this.ctx.currentTime;

    const tok = this.ctx.createOscillator();
    const tokGain = this.ctx.createGain();
    tok.type = 'sine';
    tok.frequency.setValueAtTime(240, now);
    tok.frequency.exponentialRampToValueAtTime(110, now + 0.07);
    tokGain.gain.setValueAtTime(0.2, now);
    tokGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.08);
    tok.connect(tokGain).connect(this.sfxGain);
    tok.start(now);
    tok.stop(now + 0.09);

    [880.0, 1174.66, 1567.98].forEach((hz, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = idx === 2 ? 'sine' : 'triangle';
      const t0 = now + idx * 0.04;
      osc.frequency.setValueAtTime(hz, t0);
      gain.gain.setValueAtTime(0.12, t0);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.18);
      osc.connect(gain).connect(this.sfxGain);
      osc.start(t0);
      osc.stop(t0 + 0.2);
    });
  }

  playFinalCut() {
    if (!this.ensureContext() || this.muted) return;
    const now = this.ctx.currentTime;

    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(146.83, now);
    sub.frequency.exponentialRampToValueAtTime(49.0, now + 0.55);
    subGain.gain.setValueAtTime(0.28, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
    sub.connect(subGain).connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 0.65);

    [523.25, 783.99, 1046.5, 1567.98].forEach((hz, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(hz, now + idx * 0.03);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.09, now + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.72);
      osc.connect(gain).connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.75);
    });
  }

  playVictory() {
    if (!this.ensureContext() || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((hz, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const t0 = now + idx * 0.09;
      osc.frequency.setValueAtTime(hz, t0);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.18, t0 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.48);
      osc.connect(gain).connect(this.sfxGain);
      osc.start(t0);
      osc.stop(t0 + 0.52);
    });
  }

  /**
   * Distinguished golden harmonic flourish for clearing a chamber with a single blade.
   */
  playOneSliceMaster() {
    if (!this.ensureContext() || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [659.25, 987.77, 1318.51, 1567.98, 2093.0];
    notes.forEach((hz, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      const t0 = now + idx * 0.065;
      osc.frequency.setValueAtTime(hz, t0);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.14, t0 + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.56);
      osc.connect(gain).connect(this.sfxGain);
      osc.start(t0);
      osc.stop(t0 + 0.6);
    });
  }

  playDefeat() {
    if (!this.ensureContext() || this.muted) return;
    const now = this.ctx.currentTime;
    [349.23, 311.13, 261.63].forEach((hz, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      const t0 = now + idx * 0.14;
      osc.frequency.setValueAtTime(hz, t0);
      gain.gain.setValueAtTime(0.14, t0);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.35);
      osc.connect(gain).connect(this.sfxGain);
      osc.start(t0);
      osc.stop(t0 + 0.38);
    });
  }
}
