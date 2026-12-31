/* ==========================================================================
   FANG & FUNK — Web Audio API Synthesizer, Clock, FFT Visualizer & Library
   Supports procedural songs, imported MP3/WAV/OGG, playbackRate & metronome.
   ========================================================================== */

(function () {
  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.masterGain = null;
      this.analyser = null;
      this.freqData = null;

      this.musicGain = null;
      this.sfxGain = null;
      this.vocalPlayerGain = null;
      this.vocalOppGain = null;

      this.volume = 0.8;
      this.noiseBuffer = null;

      // Timing state
      this.playing = false;
      this.paused = false;
      this.playbackRate = 1.0;
      this.metronome = false;
      this.startTime = 0; // audioCtx.currentTime anchored to song time 0 (scaled)
      this.pauseElapsed = 0; // song ms
      this.songDuration = 60000;

      // Procedural scheduler
      this.songData = null;
      this.scheduleTimer = null;
      this.nextStepIndex = 0;

      // Multi-song custom audio buffer library (supports Inst + Voices stems!)
      this.bufferMap = new Map(); // songId -> AudioBuffer (single-stem own song)
      this.stemMap = new Map();   // songId -> { inst, voices, voicesPlayer, voicesOpp }
      this.customBuffer = null;   // active single buffer
      this.activeStems = null;    // active multi-stem buffers
      this.customSource = null;
      this.activeSources = [];    // currently playing BufferSourceNodes
      this.sfxSources = new Set(); // tracked mod SFX sources
      this.taggedSfx = new Map();  // tag -> { buf, src, gain, startTime, offsetSec, volume, paused, rate }
      this.playerStemGain = null;
      this.oppStemGain = null;
      this.sharedVoiceGain = null;
    }

    ensureContext() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AC();

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.volume;

        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 128;
        this.analyser.smoothingTimeConstant = 0.78;
        this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

        this.masterGain.connect(this.analyser);
        this.analyser.connect(this.ctx.destination);

        this.musicGain = this.ctx.createGain();
        this.musicGain.gain.value = 0.74;
        this.musicGain.connect(this.masterGain);

        this.sfxGain = this.ctx.createGain();
        this.sfxGain.gain.value = 0.65;
        this.sfxGain.connect(this.masterGain);

        this.vocalPlayerGain = this.ctx.createGain();
        this.vocalPlayerGain.gain.value = 0.56;
        this.vocalPlayerGain.connect(this.masterGain);

        this.vocalOppGain = this.ctx.createGain();
        this.vocalOppGain.gain.value = 0.52;
        this.vocalOppGain.connect(this.masterGain);

        this.playerStemGain = this.ctx.createGain();
        this.playerStemGain.gain.value = 1.0;
        this.playerStemGain.connect(this.masterGain);

        this.oppStemGain = this.ctx.createGain();
        this.oppStemGain.gain.value = 1.0;
        this.oppStemGain.connect(this.masterGain);

        this.sharedVoiceGain = this.ctx.createGain();
        this.sharedVoiceGain.gain.value = 1.0;
        this.sharedVoiceGain.connect(this.masterGain);

        // Short noise buffer for snares/hats/explosions
        const sampleRate = this.ctx.sampleRate;
        const len = sampleRate * 0.5;
        this.noiseBuffer = this.ctx.createBuffer(1, len, sampleRate);
        const data = this.noiseBuffer.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    }

    setVolume(v) {
      this.volume = Math.max(0, Math.min(1, v));
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
      }
    }

    getFrequencyBins(count = 24) {
      if (!this.analyser || !this.freqData || !this.playing || this.paused) {
        return new Float32Array(count);
      }
      this.analyser.getByteFrequencyData(this.freqData);
      const out = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        const idx = Math.floor((i / count) * (this.freqData.length * 0.85));
        out[i] = this.freqData[idx] / 255;
      }
      return out;
    }

    async decodeAudioBlobOrFile(blobOrFile, songId = null) {
      this.ensureContext();
      const buf = await blobOrFile.arrayBuffer();
      const decoded = await this.ctx.decodeAudioData(buf);
      if (songId) this.bufferMap.set(songId, decoded);
      this.customBuffer = decoded;
      return decoded;
    }

    async loadCustomAudioFile(file, songId = null) {
      const decoded = await this.decodeAudioBlobOrFile(file, songId);
      return decoded.duration * 1000;
    }

    hasBufferForSong(songId) {
      return this.bufferMap.has(songId) || this.stemMap.has(songId);
    }

    hasStemsForSong(songId) {
      return this.stemMap.has(songId);
    }

    setSongStems(songId, stemsObj) {
      // stemsObj: { inst, voices?, voicesPlayer?, voicesOpp? }
      this.stemMap.set(songId, stemsObj);
    }

    selectSongBuffer(songId) {
      this.activeStems = this.stemMap.get(songId) || null;
      this.customBuffer = this.bufferMap.get(songId) || (this.activeStems && this.activeStems.inst) || null;
      return Boolean(this.activeStems || this.customBuffer);
    }

    setPlayerVocalMuted(muted) {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      const target = muted ? 0.0 : 1.0;
      if (this.playerStemGain) this.playerStemGain.gain.setTargetAtTime(target, t, 0.015);
      // If song uses a single shared Voices stem, dip it slightly on miss instead of killing opponent too
      if (this.sharedVoiceGain) this.sharedVoiceGain.gain.setTargetAtTime(muted ? 0.12 : 1.0, t, 0.015);
    }

    clearCustomAudio() {
      this.customBuffer = null;
      this.activeStems = null;
    }

    _startStemNodes(startAtCtxTime, offsetSec) {
      this.activeSources = [];
      const playBuf = (buf, dest) => {
        if (!buf) return;
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = this.playbackRate;
        src.connect(dest);
        src.start(startAtCtxTime, Math.max(0, offsetSec));
        this.activeSources.push(src);
        return src;
      };

      if (this.activeStems) {
        this.songDuration = Math.max(
          this.activeStems.inst ? this.activeStems.inst.duration * 1000 : 0,
          this.activeStems.voices ? this.activeStems.voices.duration * 1000 : 0,
          this.activeStems.voicesPlayer ? this.activeStems.voicesPlayer.duration * 1000 : 0,
          this.activeStems.voicesOpp ? this.activeStems.voicesOpp.duration * 1000 : 0,
          this.songDuration
        );
        this.setPlayerVocalMuted(false);
        this.customSource = playBuf(this.activeStems.inst, this.musicGain);
        playBuf(this.activeStems.voices, this.sharedVoiceGain);
        playBuf(this.activeStems.voicesPlayer, this.playerStemGain);
        playBuf(this.activeStems.voicesOpp, this.oppStemGain);
      } else if (this.customBuffer) {
        this.songDuration = this.customBuffer.duration * 1000;
        this.customSource = playBuf(this.customBuffer, this.musicGain);
      }
    }

    startSong(songData, useCustomAudio = false, startOffsetMs = 0, playbackRate = 1.0, metronome = false) {
      this.stop();
      this.ensureContext();
      this.songData = songData;
      this.playbackRate = Math.max(0.5, Math.min(2.0, playbackRate || 1.0));
      this.metronome = Boolean(metronome);
      this.songDuration = songData.durationMs || 60000;
      this.playing = true;
      this.paused = false;

      const leadInSec = 0.05;
      const startAt = this.ctx.currentTime + leadInSec;
      this.startTime = startAt - (startOffsetMs / 1000) / this.playbackRate;

      if (useCustomAudio && (this.activeStems || this.customBuffer)) {
        this._startStemNodes(startAt, startOffsetMs / 1000);
        if (this.metronome) {
          const stepMs = (60000 / songData.bpm) / 4;
          this.nextStepIndex = Math.max(0, Math.floor(startOffsetMs / stepMs));
          this._scheduleLoop(true);
        }
      } else {
        const stepMs = (60000 / songData.bpm) / 4;
        this.nextStepIndex = Math.max(0, Math.floor(startOffsetMs / stepMs));
        this._scheduleLoop(false);
      }
    }

    pause() {
      if (!this.playing || this.paused) return;
      this.pauseElapsed = this.getSongTimeMs();
      this.paused = true;
      if (this.scheduleTimer) {
        clearTimeout(this.scheduleTimer);
        this.scheduleTimer = null;
      }
      this.activeSources.forEach((s) => { try { s.stop(); } catch (_) {} });
      this.activeSources = [];
      this.sfxSources.forEach((s) => { try { s.stop(); } catch (_) {} });
      this.sfxSources.clear();
      this.customSource = null;
    }

    playSfxBuffer(buf, volume = 1.0) {
      if (!buf) return;
      this.ensureContext();
      try {
        const src = this.ctx.createBufferSource();
        const g = this.ctx.createGain();
        g.gain.value = Math.max(0, Math.min(1, volume));
        src.buffer = buf;
        src.connect(g);
        g.connect(this.sfxGain || this.masterGain);
        this.sfxSources.add(src);
        src.onended = () => this.sfxSources.delete(src);
        src.start();
      } catch (_) {}
    }

    resume(useCustomAudio = false) {
      if (!this.playing || !this.paused) return;
      this.ensureContext();
      const resumeMs = Math.max(0, this.pauseElapsed);
      this.paused = false;
      const startAt = this.ctx.currentTime;
      this.startTime = startAt - (resumeMs / 1000) / this.playbackRate;

      if (useCustomAudio && (this.activeStems || this.customBuffer)) {
        this._startStemNodes(startAt, resumeMs / 1000);
        if (this.metronome && this.songData) {
          const stepMs = (60000 / this.songData.bpm) / 4;
          this.nextStepIndex = Math.max(0, Math.floor(resumeMs / stepMs));
          this._scheduleLoop(true);
        }
      } else if (this.songData) {
        const stepMs = (60000 / this.songData.bpm) / 4;
        this.nextStepIndex = Math.max(0, Math.floor(resumeMs / stepMs));
        this._scheduleLoop(false);
      }
    }

    stop() {
      this.playing = false;
      this.paused = false;
      if (this.scheduleTimer) {
        clearTimeout(this.scheduleTimer);
        this.scheduleTimer = null;
      }
      this.activeSources.forEach((s) => { try { s.stop(); } catch (_) {} });
      this.activeSources = [];
      this.sfxSources.forEach((s) => { try { s.stop(); } catch (_) {} });
      this.sfxSources.clear();
      this.taggedSfx.forEach((_, tag) => this.stopTaggedSfx(tag));
      this.customSource = null;
    }

    playTaggedSfx(tag, buf, volume = 1.0, rate = 1.0, onEnded = null) {
      if (!tag || !buf) return;
      this.stopTaggedSfx(tag);
      this.ensureContext();
      try {
        const src = this.ctx.createBufferSource();
        const g = this.ctx.createGain();
        const vol = Math.max(0, Math.min(1, Number(volume)));
        g.gain.value = vol;
        src.buffer = buf;
        src.playbackRate.value = Math.max(0.1, Number(rate) || 1);
        src.connect(g);
        g.connect(this.sfxGain || this.masterGain);
        const entry = {
          tag, buf, src, gain: g,
          startTime: this.ctx.currentTime,
          offsetSec: 0,
          volume: vol,
          paused: false,
          rate: src.playbackRate.value,
          onEnded: typeof onEnded === 'function' ? onEnded : null,
        };
        this.taggedSfx.set(tag, entry);
        src.onended = () => {
          if (this.taggedSfx.get(tag) === entry && !entry.paused) {
            this.taggedSfx.delete(tag);
            if (entry.onEnded) entry.onEnded(tag);
          }
        };
        src.start(0, 0);
      } catch (_) {}
    }

    pauseTaggedSfx(tag) {
      const entry = this.taggedSfx.get(tag);
      if (!entry || entry.paused) return;
      const elapsed = Math.max(0, (this.ctx.currentTime - entry.startTime) * entry.rate);
      entry.offsetSec = Math.min(entry.buf.duration, entry.offsetSec + elapsed);
      entry.paused = true;
      if (entry.src) {
        try { entry.src.stop(); } catch (_) {}
        entry.src = null;
      }
    }

    resumeTaggedSfx(tag) {
      const entry = this.taggedSfx.get(tag);
      if (!entry || !entry.paused) return;
      if (entry.offsetSec >= entry.buf.duration) {
        this.taggedSfx.delete(tag);
        return;
      }
      this.ensureContext();
      try {
        const src = this.ctx.createBufferSource();
        src.buffer = entry.buf;
        src.playbackRate.value = entry.rate;
        src.connect(entry.gain);
        entry.src = src;
        entry.startTime = this.ctx.currentTime;
        entry.paused = false;
        src.onended = () => {
          if (this.taggedSfx.get(tag) === entry && !entry.paused) {
            this.taggedSfx.delete(tag);
            if (entry.onEnded) entry.onEnded(tag);
          }
        };
        src.start(0, entry.offsetSec);
      } catch (_) {}
    }

    stopTaggedSfx(tag) {
      const entry = this.taggedSfx.get(tag);
      if (!entry) return;
      entry.paused = true;
      if (entry.src) {
        try { entry.src.stop(); } catch (_) {}
        entry.src = null;
      }
      this.taggedSfx.delete(tag);
    }

    hasTaggedSfx(tag) {
      return this.taggedSfx.has(tag);
    }

    cancelTaggedSfxFade(tag) {
      const entry = this.taggedSfx.get(tag);
      if (!entry || !this.ctx) return;
      try {
        const now = this.ctx.currentTime;
        const cur = entry.gain.gain.value;
        entry.gain.gain.cancelScheduledValues(now);
        entry.gain.gain.setValueAtTime(cur, now);
        entry.volume = cur;
      } catch (_) {}
    }

    fadeTaggedSfx(tag, durationSec = 0.5, fromVal = null, toVal = 0) {
      const entry = this.taggedSfx.get(tag);
      if (!entry || !this.ctx) return;
      const now = this.ctx.currentTime;
      const to = Math.max(0, Math.min(1, Number(toVal) || 0));
      const dur = Math.max(0.01, Number(durationSec) || 0.01);
      const start = fromVal == null ? entry.volume : Math.max(0, Math.min(1, Number(fromVal) || 0));
      try {
        entry.gain.gain.cancelScheduledValues(now);
        entry.gain.gain.setValueAtTime(start, now);
        entry.gain.gain.linearRampToValueAtTime(to, now + dur);
      } catch (_) {}
      entry.volume = to;
    }

    getTaggedSfxVolume(tag) {
      const entry = this.taggedSfx.get(tag);
      return entry ? entry.volume : 0;
    }

    getTaggedSfxTime(tag) {
      const entry = this.taggedSfx.get(tag);
      if (!entry) return 0;
      const elapsed = entry.paused ? 0 : Math.max(0, (this.ctx.currentTime - entry.startTime) * entry.rate);
      return Math.min(entry.buf.duration, entry.offsetSec + elapsed) * 1000;
    }

    playSfxBuffer(buf, volume = 1.0) {
      if (!buf) return;
      this.ensureContext();
      try {
        const src = this.ctx.createBufferSource();
        const g = this.ctx.createGain();
        g.gain.value = Math.max(0, Math.min(1, volume));
        src.buffer = buf;
        src.connect(g);
        g.connect(this.sfxGain || this.masterGain);
        this.sfxSources.add(src);
        src.onended = () => this.sfxSources.delete(src);
        src.start();
      } catch (_) {}
    }

    // Live playback rate change mid-song without losing sync
    setPlaybackRateLive(newRate) {
      const clamped = Math.max(0.5, Math.min(2.0, Number(newRate) || 1.0));
      if (!this.ctx || !this.playing) {
        this.playbackRate = clamped;
        return;
      }
      if (this.paused) {
        this.playbackRate = clamped;
        return;
      }
      const curSongMs = this.getSongTimeMs();
      this.playbackRate = clamped;
      const now = this.ctx.currentTime;
      this.startTime = now - (curSongMs / 1000) / this.playbackRate;
      this.activeSources.forEach((src) => {
        try { src.playbackRate.setValueAtTime(this.playbackRate, now); } catch (_) {}
      });
    }

    // Returns song time in unscaled chart milliseconds
    getSongTimeMs() {
      if (!this.ctx || !this.playing) return 0;
      if (this.paused) return this.pauseElapsed;
      return (this.ctx.currentTime - this.startTime) * 1000 * this.playbackRate;
    }

    _scheduleLoop(metronomeOnly = false) {
      if (!this.playing || this.paused || !this.songData) return;

      const bpm = this.songData.bpm;
      const stepSec = (60 / bpm / 4) / this.playbackRate;
      const lookaheadSec = 0.16;
      const now = this.ctx.currentTime;
      const totalSteps = Math.ceil((this.songDuration / 1000) / (60 / bpm / 4)) + 2;

      while (this.nextStepIndex < totalSteps) {
        const stepTime = this.startTime + this.nextStepIndex * stepSec;
        if (stepTime > now + lookaheadSec) break;
        if (stepTime >= now - 0.03) {
          if (this.metronome && this.nextStepIndex % 4 === 0) {
            this._triggerMetronome(stepTime, this.nextStepIndex % 16 === 0);
          }
          if (!metronomeOnly) {
            this._playBackingStep(this.nextStepIndex, stepTime, stepSec);
          }
        }
        this.nextStepIndex++;
      }

      this.scheduleTimer = setTimeout(() => this._scheduleLoop(metronomeOnly), 35);
    }

    _triggerMetronome(t, downbeat) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(downbeat ? 1200 : 880, t);
      gain.gain.setValueAtTime(downbeat ? 0.18 : 0.1, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.05);
    }

    _midiToFreq(m) {
      return 440 * Math.pow(2, (m - 69) / 12);
    }

    _playBackingStep(step, t, stepSec) {
      const style = this.songData.synthStyle || 'funk';
      const s16 = step % 16;
      const bar = Math.floor(step / 16);
      const chordProg = this.songData.chords || [
        [57, 60, 64, 67],
        [53, 57, 60, 64],
        [55, 59, 62, 65],
        [52, 55, 59, 62],
      ];
      const chord = chordProg[bar % chordProg.length];
      const bassRoot = chord[0] - 12;

      let kick = false, snare = false, hat = false, openHat = false;

      if (style === 'funk') {
        kick = s16 === 0 || s16 === 6 || s16 === 10 || (bar % 2 === 1 && s16 === 14);
        snare = s16 === 4 || s16 === 12;
        hat = s16 % 2 === 0;
        openHat = s16 === 14;
      } else if (style === 'punk') {
        kick = s16 === 0 || s16 === 3 || s16 === 8 || s16 === 10;
        snare = s16 === 4 || s16 === 12 || (bar % 4 === 3 && s16 === 15);
        hat = s16 % 2 === 0 || s16 === 7 || s16 === 15;
        openHat = s16 === 6 || s16 === 14;
      } else if (style === 'boss') {
        // Furious DnB / Boss beat
        kick = s16 === 0 || s16 === 10 || (bar % 2 === 1 && s16 === 6);
        snare = s16 === 4 || s16 === 12 || (bar % 4 === 3 && (s16 === 14 || s16 === 15));
        hat = true;
        openHat = s16 === 2 || s16 === 8 || s16 === 14;
      } else {
        kick = s16 === 0 || s16 === 5 || s16 === 8 || s16 === 11 || s16 === 14;
        snare = s16 === 4 || s16 === 12 || (bar % 2 === 1 && s16 === 15);
        hat = true;
        openHat = s16 === 2 || s16 === 10;
      }

      if (kick) this._triggerKick(t, style === 'boss' ? 0.62 : style === 'overdrive' ? 0.55 : 0.48);
      if (snare) this._triggerSnare(t, style === 'boss' ? 0.34 : 0.28);
      if (hat) this._triggerHat(t, openHat ? 0.12 : 0.04, openHat ? 0.10 : 0.055);

      if (s16 === 0 || s16 === 3 || s16 === 6 || s16 === 8 || s16 === 11 || s16 === 14) {
        const octaveBump = s16 === 6 || s16 === 14 ? 12 : 0;
        const fifth = s16 === 11 ? 7 : 0;
        this._triggerBass(
          this._midiToFreq(bassRoot + octaveBump + fifth),
          t,
          stepSec * 2.2,
          style === 'boss' ? 0.32 : style === 'funk' ? 0.24 : 0.28
        );
      }

      if (style === 'funk' && (s16 === 2 || s16 === 10)) {
        this._triggerChord(chord, t, stepSec * 2.1, 0.075, 'triangle');
      } else if (style === 'punk' && (s16 === 0 || s16 === 4 || s16 === 8 || s16 === 12)) {
        this._triggerChord([chord[0], chord[2]], t, stepSec * 1.9, 0.07, 'sawtooth');
      } else if (style === 'boss' && s16 % 2 === 0) {
        const arpNote = chord[(s16 / 2) % chord.length] + 12;
        this._triggerArp(this._midiToFreq(arpNote), t, stepSec * 0.9, 0.078);
      } else if (style === 'overdrive' && s16 % 2 === 0) {
        const arpNote = chord[(s16 / 2) % chord.length] + (s16 >= 8 ? 12 : 0);
        this._triggerArp(this._midiToFreq(arpNote), t, stepSec * 1.15, 0.065);
      }
    }

    _triggerKick(t, gainAmt) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(160, t);
      osc.frequency.exponentialRampToValueAtTime(40, t + 0.11);
      gain.gain.setValueAtTime(gainAmt, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.17);
      osc.connect(gain);
      gain.connect(this.musicGain);
      osc.start(t);
      osc.stop(t + 0.18);
    }

    _triggerSnare(t, gainAmt) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = 1100;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(gainAmt, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.musicGain);
      src.start(t);
      src.stop(t + 0.13);

      const body = this.ctx.createOscillator();
      const bg = this.ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(215, t);
      body.frequency.exponentialRampToValueAtTime(105, t + 0.06);
      bg.gain.setValueAtTime(gainAmt * 0.55, t);
      bg.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      body.connect(bg);
      bg.connect(this.musicGain);
      body.start(t);
      body.stop(t + 0.09);
    }

    _triggerHat(t, dur, gainAmt) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = 6800;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(gainAmt, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.musicGain);
      src.start(t);
      src.stop(t + dur + 0.01);
    }

    _triggerBass(freq, t, dur, gainAmt) {
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(720, t);
      filter.frequency.exponentialRampToValueAtTime(180, t + dur);
      gain.gain.setValueAtTime(gainAmt, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.musicGain);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    }

    _triggerChord(notes, t, dur, gainAmt, type) {
      notes.forEach((m) => {
        const osc = this.ctx.createOscillator();
        const filter = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(this._midiToFreq(m), t);
        filter.type = 'lowpass';
        filter.frequency.value = 1800;
        gain.gain.setValueAtTime(gainAmt, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.musicGain);
        osc.start(t);
        osc.stop(t + dur + 0.02);
      });
    }

    _triggerArp(freq, t, dur, gainAmt) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(gainAmt, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(gain);
      gain.connect(this.musicGain);
      osc.start(t);
      osc.stop(t + dur + 0.01);
    }

    playVocalNote(isPlayer, lane, durationMs = 180, pitchMidi = null) {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      const dur = Math.max(0.09, Math.min(1.6, (durationMs / 1000) / this.playbackRate));
      const baseScale = isPlayer ? [69, 72, 74, 76] : [57, 60, 62, 64];
      const midi = pitchMidi || baseScale[lane % 4];
      const freq = this._midiToFreq(midi) * (this.playbackRate > 1.25 ? 1.06 : 1.0);

      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = isPlayer ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(freq * (isPlayer ? 1.0 : 0.995), t);
      osc.frequency.exponentialRampToValueAtTime(freq, t + 0.03);
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(isPlayer ? 1350 : 720, t);
      filter.Q.value = isPlayer ? 1.8 : 2.6;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(isPlayer ? 0.42 : 0.36, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(isPlayer ? this.vocalPlayerGain : this.vocalOppGain);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    }

    playCountdownTick(step) {
      this.ensureContext();
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(step === 0 ? 880 : 440, t);
      gain.gain.setValueAtTime(0.14, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + (step === 0 ? 0.24 : 0.12));
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.26);
    }

    playHitTick() {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1400, t);
      osc.frequency.exponentialRampToValueAtTime(520, t + 0.035);
      gain.gain.setValueAtTime(0.18, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.045);
    }

    playGoldChime() {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      [1046.5, 1318.5].forEach((f, i) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, t + i * 0.035);
        gain.gain.setValueAtTime(0.18, t + i * 0.035);
        gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.035 + 0.22);
        osc.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(t + i * 0.035);
        osc.stop(t + i * 0.035 + 0.24);
      });
    }

    playMineBoom() {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(900, t);
      filter.frequency.exponentialRampToValueAtTime(120, t + 0.28);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.45, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxGain);
      src.start(t);
      src.stop(t + 0.32);
    }

    playMissBuzz() {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(130, t);
      osc.frequency.linearRampToValueAtTime(88, t + 0.11);
      gain.gain.setValueAtTime(0.16, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.14);
    }

    playFeverActivate() {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, t + idx * 0.04);
        gain.gain.setValueAtTime(0.18, t + idx * 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.04 + 0.45);
        osc.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(t + idx * 0.04);
        osc.stop(t + idx * 0.04 + 0.48);
      });
    }

    playUiClick(high = false) {
      this.ensureContext();
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(high ? 660 : 520, t);
      osc.frequency.exponentialRampToValueAtTime(high ? 920 : 380, t + 0.055);
      gain.gain.setValueAtTime(0.12, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.07);
    }
  }

  window.FangAudio = new AudioEngine();
})();
