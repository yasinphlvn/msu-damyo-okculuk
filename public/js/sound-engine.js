/* ==========================================================================
   OKZAR Archery Web Audio Synthesizer
   Zero-dependency real-time audio synthesis:
   - Authentic bowstring twang + arrow flight whoosh + straw target thwack
   - Realistic layered crowd applause & Olympic chimes for 10 & X hits
   - Perfect End fanfare & Rank-Up brass stinger
   ========================================================================== */

(function (global) {
  'use strict';

  class ArcherySoundEngine {
    constructor() {
      this.ctx = null;
      let savedMuted = false;
      try {
        savedMuted = localStorage.getItem('yg_apex_muted') === 'true';
      } catch {
        savedMuted = false;
      }
      this.muted = savedMuted;
      this.noiseBuffer = null;
    }

    ensureContext() {
      if (this.muted) return null;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!this.ctx) {
        this.ctx = new AudioCtx();
        this.noiseBuffer = this._createNoiseBuffer(this.ctx, 2.5);
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    unlock() {
      const ctx = this.ensureContext();
      if (!ctx) return false;
      try {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        gain.gain.value = 0.0001;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.02);
        return true;
      } catch {
        return false;
      }
    }

    setMuted(flag) {
      this.muted = Boolean(flag);
      try {
        localStorage.setItem('yg_apex_muted', String(this.muted));
      } catch {
        // ignore storage errors in restricted WebViews
      }
      return this.muted;
    }

    toggleMute() {
      const next = !this.muted;
      this.setMuted(next);
      if (!next) {
        this.unlock();
        this.playClick();
      }
      return next;
    }

    _createNoiseBuffer(ctx, durationSec) {
      const sampleRate = ctx.sampleRate;
      const length = Math.floor(sampleRate * durationSec);
      const buffer = ctx.createBuffer(1, length, sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      return buffer;
    }

    playClick() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(680, now);
      osc.frequency.exponentialRampToValueAtTime(320, now + 0.045);
      g.gain.setValueAtTime(0.08, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.055);
    }

    // Authentic Arrow Shot: bowstring twang + flight whoosh + straw target THWACK
    playArrowShot(scoreVal, flightSec = 0.095) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const val = String(scoreVal).toUpperCase();
      const isMiss = val === 'M';

      // A. Bowstring release twang
      const twang = ctx.createOscillator();
      const twangG = ctx.createGain();
      twang.type = 'sawtooth';
      twang.frequency.setValueAtTime(185, now);
      twang.frequency.exponentialRampToValueAtTime(76, now + 0.09);
      const twangFilter = ctx.createBiquadFilter();
      twangFilter.type = 'lowpass';
      twangFilter.frequency.setValueAtTime(950, now);
      twangG.gain.setValueAtTime(0.14, now);
      twangG.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      twang.connect(twangFilter);
      twangFilter.connect(twangG);
      twangG.connect(ctx.destination);
      twang.start(now);
      twang.stop(now + 0.11);

      // B. Arrow flight air-cutting whoosh
      const whoosh = ctx.createBufferSource();
      whoosh.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 2.6;
      bp.frequency.setValueAtTime(2800, now + 0.01);
      bp.frequency.exponentialRampToValueAtTime(780, now + 0.12);
      const wGain = ctx.createGain();
      wGain.gain.setValueAtTime(0.001, now + 0.01);
      wGain.gain.linearRampToValueAtTime(0.18, now + 0.045);
      wGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      whoosh.connect(bp);
      bp.connect(wGain);
      wGain.connect(ctx.destination);
      whoosh.start(now + 0.01);
      whoosh.stop(now + 0.14);

      // C. Target impact THWACK when the arrow lands
      const impT = now + flightSec;
      if (isMiss) {
        // Hollow miss thud
        const missOsc = ctx.createOscillator();
        const missG = ctx.createGain();
        missOsc.type = 'sine';
        missOsc.frequency.setValueAtTime(120, impT);
        missOsc.frequency.exponentialRampToValueAtTime(52, impT + 0.14);
        missG.gain.setValueAtTime(0.14, impT);
        missG.gain.exponentialRampToValueAtTime(0.001, impT + 0.15);
        missOsc.connect(missG);
        missG.connect(ctx.destination);
        missOsc.start(impT);
        missOsc.stop(impT + 0.16);
        return;
      }

      // Solid foam/straw bullseye thud
      const thud = ctx.createOscillator();
      const thudG = ctx.createGain();
      const numScore = val === 'X' ? 10 : Number(val) || 5;
      const baseFreq = 135 + numScore * 6;
      thud.type = 'triangle';
      thud.frequency.setValueAtTime(baseFreq, impT);
      thud.frequency.exponentialRampToValueAtTime(46, impT + 0.11);
      thudG.gain.setValueAtTime(0.32, impT);
      thudG.gain.exponentialRampToValueAtTime(0.001, impT + 0.13);
      thud.connect(thudG);
      thudG.connect(ctx.destination);
      thud.start(impT);
      thud.stop(impT + 0.14);

      // Crisp straw-pierce transient noise
      const snap = ctx.createBufferSource();
      snap.buffer = this.noiseBuffer;
      const snapFilter = ctx.createBiquadFilter();
      snapFilter.type = 'bandpass';
      snapFilter.frequency.value = 1400 + numScore * 80;
      snapFilter.Q.value = 1.4;
      const snapG = ctx.createGain();
      snapG.gain.setValueAtTime(0.22, impT);
      snapG.gain.exponentialRampToValueAtTime(0.001, impT + 0.048);
      snap.connect(snapFilter);
      snapFilter.connect(snapG);
      snapG.connect(ctx.destination);
      snap.start(impT);
      snap.stop(impT + 0.055);

      // Trigger applause & fanfare on 10 or X!
      if (val === 'X') {
        this._playXCelebration(impT + 0.05);
      } else if (val === '10') {
        this._playTenCelebration(impT + 0.05);
      } else if (val === '9') {
        // Subtle crisp gold ring ping
        this._playNote(ctx, 880, impT + 0.03, 0.18, 'sine', 0.06);
      }
    }

    _playNote(ctx, freq, startTime, duration, type = 'sine', peakGain = 0.12) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, startTime);
      g.gain.setValueAtTime(0.001, startTime);
      g.gain.linearRampToValueAtTime(peakGain, startTime + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(startTime);
      osc.stop(startTime + duration + 0.02);
    }

    // Layered realistic crowd applause synthesizer
    _playApplause(ctx, startTime, clapCount = 26, spreadSec = 1.25, intensity = 0.13) {
      // Soft crowd ambience bed
      const bed = ctx.createBufferSource();
      bed.buffer = this.noiseBuffer;
      const bedFilter = ctx.createBiquadFilter();
      bedFilter.type = 'bandpass';
      bedFilter.frequency.value = 1150;
      bedFilter.Q.value = 0.7;
      const bedG = ctx.createGain();
      bedG.gain.setValueAtTime(0.001, startTime);
      bedG.gain.linearRampToValueAtTime(intensity * 0.52, startTime + 0.18);
      bedG.gain.exponentialRampToValueAtTime(0.001, startTime + spreadSec + 0.35);
      bed.connect(bedFilter);
      bedFilter.connect(bedG);
      bedG.connect(ctx.destination);
      bed.start(startTime);
      bed.stop(startTime + spreadSec + 0.4);

      // Individual staggered hand-clap transients
      for (let i = 0; i < clapCount; i++) {
        const progress = i / clapCount;
        const offset = Math.pow(progress, 0.92) * spreadSec + (Math.random() * 0.045);
        const t = startTime + offset;
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 950 + Math.random() * 1450;
        bp.Q.value = 1.8 + Math.random() * 1.2;
        const g = ctx.createGain();
        const env = (1 - progress * 0.65) * intensity * (0.65 + Math.random() * 0.6);
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(env, t + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 0.042 + Math.random() * 0.025);
        src.connect(bp);
        bp.connect(g);
        g.connect(ctx.destination);
        src.start(t, Math.random() * 0.8, 0.08);
      }
    }

    _playTenCelebration(startTime) {
      const ctx = this.ctx;
      if (!ctx) return;
      // Bright gold double-chime
      this._playNote(ctx, 1046.5, startTime, 0.32, 'sine', 0.11);
      this._playNote(ctx, 1318.5, startTime + 0.07, 0.42, 'sine', 0.12);
      // Warm stadium applause
      this._playApplause(ctx, startTime + 0.04, 28, 1.25, 0.14);
    }

    _playXCelebration(startTime) {
      const ctx = this.ctx;
      if (!ctx) return;
      // Olympic bullseye fanfare arpeggio
      this._playNote(ctx, 783.99, startTime, 0.25, 'triangle', 0.12);
      this._playNote(ctx, 1046.5, startTime + 0.07, 0.3, 'triangle', 0.13);
      this._playNote(ctx, 1318.5, startTime + 0.14, 0.38, 'triangle', 0.14);
      this._playNote(ctx, 1567.98, startTime + 0.21, 0.65, 'sine', 0.16);
      // Big standing applause
      this._playApplause(ctx, startTime + 0.05, 42, 1.75, 0.18);
    }

    playEndSaved(isPerfect = false) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      if (isPerfect) {
        // Grand Perfect End Fanfare + Standing Ovation
        const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
        notes.forEach((f, idx) => {
          this._playNote(ctx, f, now + idx * 0.08, 0.55, 'triangle', 0.13);
        });
        this._playApplause(ctx, now + 0.15, 52, 2.1, 0.19);
      } else {
        // Crisp tactical confirmation chime
        this._playNote(ctx, 587.33, now, 0.16, 'sine', 0.09);
        this._playNote(ctx, 880.0, now + 0.09, 0.26, 'sine', 0.1);
      }
    }

    // Ekran geçişi: hızla geçen hava sesi ve tok bir vuruş
    playWhoosh() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const air = ctx.createBufferSource();
      air.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 1.4;
      filter.frequency.setValueAtTime(300, now);
      filter.frequency.exponentialRampToValueAtTime(2600, now + 0.32);
      filter.frequency.exponentialRampToValueAtTime(400, now + 0.75);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.16, now + 0.3);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
      air.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      air.start(now);
      air.stop(now + 0.8);
      this._playDrum(ctx, now + 0.34, 0.24);
    }

    // İki notalı çan: yeni duyuru geldi
    playNotice() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime + 0.02;
      this._playNote(ctx, 783.99, now, 0.45, 'sine', 0.13);
      this._playNote(ctx, 1174.66, now + 0.16, 0.75, 'sine', 0.13);
    }

    // Savaş borusu ve iki davul: düello daveti geldi
    playDuelChallenge() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime + 0.02;
      this._playDrum(ctx, now);
      this._playDrum(ctx, now + 0.22);
      [[196, 0, 0.42], [293.66, 0.36, 0.95]].forEach(([freq, at, length]) => {
        this._playNote(ctx, freq, now + at, length, 'sawtooth', 0.07);
        this._playNote(ctx, freq * 1.5, now + at, length, 'triangle', 0.08);
      });
    }

    // Hızlanan davullar, sonra iki okun çarpışması (hitAfter saniye sonra)
    playDuelClash(hitAfter) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      [0, 0.34, 0.6, 0.8, 0.94].forEach((t) => this._playDrum(ctx, now + t));
      const hit = now + hitAfter;
      this._playDrum(ctx, hit, 0.5);
      const crash = ctx.createBufferSource();
      crash.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = 1800;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.24, hit);
      gain.gain.exponentialRampToValueAtTime(0.001, hit + 0.9);
      crash.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      crash.start(hit);
      crash.stop(hit + 0.95);
      [146.83, 220, 293.66, 440].forEach((freq) => this._playNote(ctx, freq, hit, 1.6, 'sawtooth', 0.045));
    }

    playDuelLoss() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      [392, 349.23, 293.66].forEach((freq, i) => this._playNote(ctx, freq, now + i * 0.22, 0.6, 'triangle', 0.1));
    }

    // Ceza: iki tok vuruş ve alçalan boru
    playPenalty() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      this._playDrum(ctx, now + 0.3, 0.5);
      this._playDrum(ctx, now + 0.52, 0.4);
      [196, 155.56].forEach((freq, i) => this._playNote(ctx, freq, now + 0.3 + i * 0.32, 0.6, 'sawtooth', 0.07));
    }

    /** Kalp atışı: Baskı Antrenmanı'nda atış süresince, Final Gecesi'nde oklar açılırken (daha yüksek) */
    playHeartbeat(level = 0.4) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      this._playDrum(ctx, ctx.currentTime, level);
      this._playDrum(ctx, ctx.currentTime + 0.2, level * 0.6);
    }

    _playDrum(ctx, at, peakGain = 0.32) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(130, at);
      osc.frequency.exponentialRampToValueAtTime(44, at + 0.2);
      g.gain.setValueAtTime(peakGain, at);
      g.gain.exponentialRampToValueAtTime(0.001, at + 0.28);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.3);
    }

    /**
     * Resmî atış sinyali. count: 1 başla, 2 hatta geç, 3 puanlama, 5 durdur.
     * kind: 'horn' atış alanı kornası, 'whistle' hakem düdüğü
     */
    playSignal(count, kind = 'horn') {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const urgent = count >= 5;
      const length = urgent ? 0.5 : 0.85;
      const gap = urgent ? 0.2 : 0.4;
      for (let i = 0; i < count; i += 1) {
        const at = ctx.currentTime + 0.03 + i * (length + gap);
        if (kind === 'whistle') this._playWhistle(ctx, at, length);
        else this._playHorn(ctx, at, length);
      }
    }

    _signalOut(ctx, at, length, peak) {
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(peak, at + 0.025);
      gain.gain.setValueAtTime(peak, at + length - 0.07);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
      const limiter = ctx.createDynamicsCompressor();
      gain.connect(limiter);
      limiter.connect(ctx.destination);
      return gain;
    }

    // Havalı korna: hafif akortsuz üç ses, diyaframın sertliği ve nefesin hışırtısı
    _playHorn(ctx, at, length) {
      const out = this._signalOut(ctx, at, length, 0.5);
      const drive = ctx.createWaveShaper();
      drive.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh(((i - 128) / 128) * 3));
      const body = ctx.createBiquadFilter();
      body.type = 'lowpass';
      body.frequency.value = 3200;
      const presence = ctx.createBiquadFilter();
      presence.type = 'peaking';
      presence.frequency.value = 1250;
      presence.Q.value = 1.1;
      presence.gain.value = 8;
      drive.connect(body);
      body.connect(presence);
      presence.connect(out);
      [[392, 0.34], [394.5, 0.28], [494, 0.3], [784, 0.12]].forEach(([freq, level]) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq * 0.93, at);
        osc.frequency.exponentialRampToValueAtTime(freq, at + 0.06);
        osc.frequency.setValueAtTime(freq, at + length - 0.08);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.95, at + length);
        g.gain.value = level;
        osc.connect(g);
        g.connect(drive);
        osc.start(at);
        osc.stop(at + length + 0.02);
      });
      this._playBreath(ctx, out, at, length, 2600, 0.05);
    }

    // Bilyeli hakem düdüğü: iki yakın tiz ses ve bilyenin titretmesi
    _playWhistle(ctx, at, length) {
      const out = this._signalOut(ctx, at, length, 0.4);
      const trill = ctx.createGain();
      trill.gain.value = 0.62;
      const pea = ctx.createOscillator();
      const depth = ctx.createGain();
      pea.type = 'triangle';
      pea.frequency.setValueAtTime(26, at);
      pea.frequency.linearRampToValueAtTime(38, at + length * 0.4);
      depth.gain.value = 0.38;
      pea.connect(depth);
      depth.connect(trill.gain);
      trill.connect(out);
      [[2480, 0.5], [2710, 0.4], [4960, 0.06]].forEach(([freq, level]) => {
        const osc = ctx.createOscillator();
        const wobble = ctx.createGain();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq * 0.9, at);
        osc.frequency.exponentialRampToValueAtTime(freq, at + 0.05);
        wobble.gain.value = freq * 0.018;
        pea.connect(wobble);
        wobble.connect(osc.frequency);
        g.gain.value = level;
        osc.connect(g);
        g.connect(trill);
        osc.start(at);
        osc.stop(at + length + 0.02);
      });
      pea.start(at);
      pea.stop(at + length + 0.02);
      this._playBreath(ctx, out, at, length, 3400, 0.09);
    }

    _playBreath(ctx, out, at, length, freq, level) {
      const air = ctx.createBufferSource();
      air.buffer = this.noiseBuffer;
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = freq;
      band.Q.value = 0.9;
      const g = ctx.createGain();
      g.gain.value = level;
      air.connect(band);
      band.connect(g);
      g.connect(out);
      air.start(at);
      air.stop(at + length + 0.02);
    }

    playRankUp() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      this._playNote(ctx, 659.25, now, 0.16, 'triangle', 0.09);
      this._playNote(ctx, 830.61, now + 0.08, 0.18, 'triangle', 0.1);
      this._playNote(ctx, 987.77, now + 0.16, 0.32, 'triangle', 0.11);
    }
  }

  global.ArcherySound = new ArcherySoundEngine();
})(window);
