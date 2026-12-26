/* ==========================================================================
   FANG & FUNK — Core Rhythm Gameplay Loop v2.0
   Note skins, Hazard Mines, Golden Fever Notes, Modifiers, EARLY/LATE ms,
   On-canvas Combo Counter, Real-Time FFT Visualizer & Practice Mode.
   ========================================================================== */

(function () {
  const NOTE_SKINS = {
    neon:   ['#ff4fd8', '#00e5ff', '#76ff33', '#ff5540'],
    pastel: ['#ff9cee', '#85e3ff', '#bffcc6', '#ffc9a2'],
    retro:  ['#ff004d', '#29adff', '#00e436', '#ffa300'],
    mono:   ['#ffffff', '#cbd5e1', '#94a3b8', '#e2e8f0'],
  };
  const LANE_ANGLES = [Math.PI, Math.PI / 2, -Math.PI / 2, 0];
  const INK = '#070412';

  const JUDGE = { SICK: 48, GOOD: 95, BAD: 138, SHIT: 168 };

  class RhythmGame {
    constructor(canvas, callbacks) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.cb = callbacks || {};

      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);

      this.mode = 'title';
      this.lastFrameTime = performance.now();

      this.settings = {
        downscroll: false,
        ghostTap: true,
        botplay: false,
        hitSound: false,
        scrollSpeed: 1.8,
        offsetMs: 0,
        volume: 0.8,
        noteSkin: 'neon',
        showTiming: true,
      };

      this.modifiers = {
        playbackRate: 1.0, // 0.75 | 1.0 | 1.25 | 1.5
        mirror: false,
        randomizer: false,
        noFail: false,
        suddenDeath: false,
        metronome: false,
      };

      this.song = window.FangSongs.list[0];
      this.difficulty = 'normal';
      this.chart = null;
      this.useCustomAudio = false;

      // Stats
      this.score = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.health = 0.5;
      this.counts = { sick: 0, good: 0, bad: 0, shit: 0, miss: 0, minesHit: 0, goldsHit: 0 };
      this.feverActivatedCount = 0;

      // Fever
      this.feverCharge = 0;
      this.feverActive = false;
      this.feverTimer = 0;

      // Animation
      this.beatPulse = 0;
      this.lastBeatIndex = -1;
      this.playerPose = 'idle';
      this.playerPoseTimer = 0;
      this.oppPose = 'idle';
      this.oppPoseTimer = 0;
      this.gfPoseTimer = 0;
      this.cameraFocus = 0;
      this.countdownValue = 3;
      this.countdownTimer = 0;
      this.screenShake = 0;
      this.comboBounce = 0;
      this.lastTimingTag = ''; // e.g. "EARLY -22ms"
      this.lastTimingColor = '#fff';
      this.lastTimingAlpha = 0;

      // PsychEngine live event & world camera state
      this.gfSpeed = 1;
      this.gfDanceLeft = false;
      this.camZoomBoost = 0;
      this.flashAlpha = 0;
      this.flashColor = '#ffffff';
      this.cameraOverrideFocus = null;
      this.cameraOverrideWorld = null; // { x, y } from Camera Follow Pos
      this.camWorldX = 640;
      this.camWorldY = 360;
      this.dynamicScrollSpeed = null;
      this.liveBpmOverride = null;

      // PsychEngine Lua runtime, sprites, tweens, timers & BG/FG overlays
      this.luaRuntimes = [];
      this.luaSprites = new Map();
      this.tweens = new Map();
      this.luaTimers = new Map();
      this.noteAngleOffsets = [0, 0, 0, 0, 0, 0, 0, 0];
      this.noteAlphaOverrides = [1, 1, 1, 1, 1, 1, 1, 1];
      this.noteYOffsets = [0, 0, 0, 0, 0, 0, 0, 0];
      this.tintCanvas = document.createElement('canvas');
      this.tintCtx = this.tintCanvas.getContext('2d');
      this.lastStepIndex = -1;
      this.charProps = {
        boyfriend: { x: 0, y: 0, alpha: 1, order: 10, color: null },
        dad: { x: 0, y: 0, alpha: 1, order: 9, color: null },
        gf: { x: 0, y: 0, alpha: 1, order: 6, color: null },
      };
      this.bgOverlay = { color: '#000000', alpha: 0 };
      this.fgOverlay = { color: '#000000', alpha: 0 };
      this.bgWhite = { alpha: 0 };
      this.fgWhite = { alpha: 0 };
      this.luaCamZoom = null;
      this.luaHudZoom = 1.0;
      this.luaHudAngle = 0;
      this.luaHudAlpha = 1.0;
      this.luaCamAngle = 0;
      this.luaTexts = new Map();
      this.customNoteNoAnim = new Set();
      this._lastCamFollowKey = null;
      this.noteAtlases = new Map();

      this.laneHeld = [false, false, false, false];
      this.receptorFlash = [0, 0, 0, 0];
      this.oppReceptorFlash = [0, 0, 0, 0];

      this.particles = [];
      this.popups = [];

      this.resize();
      window.addEventListener('resize', () => this.resize());
      this.startLoop();
    }

    resize() {
      // Cap DPR at 1.5 so large 2K/4K sprite sheets and overlay blends stay locked at 60fps
      this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }

    startLoop() {
      const tick = (now) => {
        const dt = Math.min(0.05, (now - this.lastFrameTime) / 1000);
        this.lastFrameTime = now;
        this.update(dt, now / 1000);
        this.render(now / 1000);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }

    applySettings(s) {
      this.settings = { ...this.settings, ...s };
      window.FangAudio.setVolume(this.settings.volume);
    }

    applyModifiers(m) {
      this.modifiers = { ...this.modifiers, ...m };
      if (this.mode === 'playing' || this.mode === 'paused') {
        window.FangAudio.setPlaybackRateLive(this.modifiers.playbackRate);
      }
    }

    setPlaybackRate(rate) {
      const clamped = Math.round(Math.max(0.5, Math.min(2.0, Number(rate) || 1.0)) * 100) / 100;
      this.modifiers.playbackRate = clamped;
      window.FangAudio.setPlaybackRateLive(clamped);
      return clamped;
    }

    _getLaneColors() {
      return NOTE_SKINS[this.settings.noteSkin] || NOTE_SKINS.neon;
    }

    _transformChartLanes(notes) {
      let laneMap = [0, 1, 2, 3];
      if (this.modifiers.randomizer) {
        laneMap = [0, 1, 2, 3];
        for (let i = 3; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [laneMap[i], laneMap[j]] = [laneMap[j], laneMap[i]];
        }
      }
      if (this.modifiers.mirror) {
        laneMap = laneMap.map((l) => 3 - l);
      }
      return notes.map((n) => ({
        ...n,
        lane: n.side === 'player' ? laneMap[n.lane] : n.lane,
        noteType: n.noteType || 'normal',
        hit: false,
        missed: false,
        sustainHeld: false,
        sustainComplete: false,
      }));
    }

    startSong(song, difficulty, customChartOverride = null, useCustomAudio = false) {
      this.song = song;
      this.difficulty = difficulty;
      this.useCustomAudio = useCustomAudio;
      const baseChart = customChartOverride || song.buildChart(difficulty);
      this.chart = {
        ...baseChart,
        notes: this._transformChartLanes(baseChart.notes),
        events: Array.isArray(baseChart.events)
          ? baseChart.events.map((ev) => ({ ...ev, fired: false }))
          : [],
      };
      this.gfSpeed = 1;
      this.gfDanceLeft = false;
      this.camZoomBoost = 0;
      this.flashAlpha = 0;
      this.cameraOverrideFocus = null;
      this.cameraOverrideWorld = null;
      this.dynamicScrollSpeed = null;
      this.liveBpmOverride = null;
      this.luaSprites = new Map();
      this.tweens = new Map();
      this.luaTimers = new Map();
      this.noteAngleOffsets = [0, 0, 0, 0, 0, 0, 0, 0];
      this.noteAlphaOverrides = [1, 1, 1, 1, 1, 1, 1, 1];
      this.noteYOffsets = [0, 0, 0, 0, 0, 0, 0, 0];
      this.luaRuntimes = [];
      this.hxRuntimes = [];
      this.fx = { saturation: 1, contrast: 1, bloom: 0, bars: 0, warp: 0, radial: 0, heatwave: 0 };
      if (!this.webglWorld && window.FangWebGL && this.canvas) {
        this.webglWorld = new window.FangWebGL.WebGLSpriteRenderer(this.canvas);
      }
      if (this.webglWorld && this.webglWorld.ready) {
        this.webglWorld.clearCustomShaders();
      }
      if (!this.webglFx && window.FangWebGLFX && this.canvas && !(this.webglWorld && this.webglWorld.ready)) {
        this.webglFx = new window.FangWebGLFX.WebGLPostFX(this.canvas);
      }
      this.modchart = [
        { drunk: 0, drunkZ: 0, wave: 0, boost: 0, brake: 0, reverse: 0 },
        { drunk: 0, drunkZ: 0, wave: 0, boost: 0, brake: 0, reverse: 0 },
      ];
      this.lastStepIndex = -1;
      // Preserve initial sprites so direct restart resets mid-song Change Character swaps
      this._initialSprites = {
        player: song.playerSprite || null,
        opp: song.oppSprite || null,
        gf: song.gfSprite || null,
      };
      if (this._initialSprites.player) this.song.playerSprite = this._initialSprites.player;
      if (this._initialSprites.opp) this.song.oppSprite = this._initialSprites.opp;
      if (this._initialSprites.gf) this.song.gfSprite = this._initialSprites.gf;
      this.bgOverlay = { color: '#000000', alpha: 0 };
      this.fgOverlay = { color: '#000000', alpha: 0 };
      this.bgWhite = { alpha: 0 };
      this.fgWhite = { alpha: 0 };
      this.luaCamZoom = null;
      this.luaHudZoom = 1.0;
      this.luaHudAngle = 0;
      this.luaHudAlpha = 1.0;
      this.luaCamAngle = 0;
      this.luaTexts = new Map();
      this.customNoteNoAnim = new Set();
      this._lastCamFollowKey = null;
      this.noteAtlases = new Map();
      if (this.song.stageData) {
        const sd = this.song.stageData;
        const pPos = this.song.playerSprite?.atlas?.position || [0, 0];
        const oPos = this.song.oppSprite?.atlas?.position || [0, 0];
        const gPos = this.song.gfSprite?.atlas?.position || [0, 0];
        const alphaDef = sd.charAlphaDefaults || { bf: 1, dad: 1, gf: 1 };
        const orders = sd.charOrders || { bf: 10, dad: 9, gf: 6 };
        this.charProps = {
          boyfriend: { x: sd.boyfriend[0] + pPos[0], y: sd.boyfriend[1] + pPos[1], alpha: alphaDef.bf ?? 1, order: orders.bf ?? 10, color: null },
          dad: { x: sd.opponent[0] + oPos[0], y: sd.opponent[1] + oPos[1], alpha: alphaDef.dad ?? 1, order: orders.dad ?? 9, color: null },
          gf: { x: sd.girlfriend[0] + gPos[0], y: sd.girlfriend[1] + gPos[1], alpha: alphaDef.gf ?? 1, order: orders.gf ?? 6, color: null },
        };
        // Seed Codename Engine multi-layer stage sprites into luaSprites
        if (Array.isArray(sd.codenameLayers)) {
          for (const layer of sd.codenameLayers) {
            this.luaSprites.set(layer.tag, { ...layer });
          }
        }
        // Apply per-stage XML character scale overrides (e.g., <boyfriend scale="1.44"/> in Codename Engine)
        if (sd.charScales) {
          if (sd.charScales.bf && this.song.playerSprite) {
            this.song.playerSprite.scale = (this.song.playerSprite.atlas?.scale || 1) * sd.charScales.bf;
          }
          if (sd.charScales.dad && this.song.oppSprite) {
            this.song.oppSprite.scale = (this.song.oppSprite.atlas?.scale || 1) * sd.charScales.dad;
          }
          if (sd.charScales.gf && this.song.gfSprite) {
            this.song.gfSprite.scale = (this.song.gfSprite.atlas?.scale || 1) * sd.charScales.gf;
          }
        }
        const bfMidX = this.charProps.boyfriend.x + ((this.song.playerSprite?.atlas?.refWidth || 360) * (this.song.playerSprite?.atlas?.scale || 1)) * 0.5;
        const bfMidY = this.charProps.boyfriend.y + ((this.song.playerSprite?.atlas?.refHeight || 500) * (this.song.playerSprite?.atlas?.scale || 1)) * 0.5;
        const dadMidX = this.charProps.dad.x + ((this.song.oppSprite?.atlas?.refWidth || 440) * (this.song.oppSprite?.atlas?.scale || 1)) * 0.5;
        const dadMidY = this.charProps.dad.y + ((this.song.oppSprite?.atlas?.refHeight || 500) * (this.song.oppSprite?.atlas?.scale || 1)) * 0.5;
        const oCam = this.song.oppSprite?.atlas?.cameraPosition || [0, 0];
        const oHxOff = sd.charCamOffsets?.dad || [0, 0];
        this.cnCam = sd.isCodenameStage ? {
          defaultZoom: sd.defaultZoom || 0.4,
          dadZoom: sd.opponentZoom || sd.defaultZoom || 0.4,
          bfZoom: sd.playerZoom || sd.defaultZoom || 0.4,
          gfZoom: sd.gfZoom || sd.defaultZoom || 0.4,
          zoomOffset: 0,
          snapZoom: false,
          target: 0,
        } : null;
        this.camWorldX = sd.isCodenameStage ? (dadMidX + oCam[0] + oHxOff[0]) : (bfMidX + dadMidX) * 0.5;
        this.camWorldY = sd.isCodenameStage ? (dadMidY + oCam[1] + oHxOff[1] - 100) : (bfMidY + dadMidY) * 0.5;
        if (sd.isCodenameStage && this.cnCam) {
          this.luaCamZoom = this.cnCam.dadZoom;
        }
      } else {
        this.charProps = {
          boyfriend: { x: 770, y: 100, alpha: 1, order: 10 },
          dad: { x: 100, y: 100, alpha: 1, order: 9 },
          gf: { x: 400, y: 130, alpha: 1, order: 6 },
        };
      }
      this._initModLua();
      this._initCodenameHScript();
      // GPU texture warm-up during countdown so mid-song character swaps never stall a frame
      this._warmUpModTextures();

      this.score = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.health = 0.5;
      this.counts = { sick: 0, good: 0, bad: 0, shit: 0, miss: 0, minesHit: 0, goldsHit: 0 };
      this.feverActivatedCount = 0;
      this.feverCharge = 0;
      this.feverActive = false;
      this.feverTimer = 0;
      this.playerPose = 'idle';
      this.oppPose = 'idle';
      this.playerPoseTimer = 0;
      this.oppPoseTimer = 0;
      this.lastBeatIndex = -1;
      this.particles = [];
      this.popups = [];
      this.laneHeld = [false, false, false, false];
      this.receptorFlash = [0, 0, 0, 0];
      this.oppReceptorFlash = [0, 0, 0, 0];
      this.screenShake = 0;
      this.lastTimingAlpha = 0;

      this.mode = 'countdown';
      this.countdownValue = 3;
      this.countdownTimer = 0.6;
      window.FangAudio.stop();
      window.FangAudio.playCountdownTick(3);
      this._pushHud();
    }

    pause() {
      if (this.mode !== 'playing') return;
      this.mode = 'paused';
      window.FangAudio.pause();
    }

    resume() {
      if (this.mode !== 'paused') return;
      this.mode = 'playing';
      window.FangAudio.resume(this.useCustomAudio);
    }

    stopToMenu() {
      window.FangAudio.stop();
      this.mode = 'title';
    }

    activateFever() {
      if (this.mode !== 'playing' || this.feverActive || this.feverCharge < 100) return false;
      this.feverActive = true;
      this.feverTimer = 8.0;
      this.feverCharge = 100;
      this.feverActivatedCount++;
      this.screenShake = 11;
      this.beatPulse = 1.0;
      this.health = Math.min(1, this.health + 0.16);
      window.FangAudio.playFeverActivate();
      this.popups.push({
        text: 'FEVER ×2!!',
        color: '#ffde3b',
        x: this.width * 0.5,
        y: this.height * 0.34,
        vy: -55,
        life: 1.15,
        maxLife: 1.15,
        scale: 1.5,
      });
      this._spawnBurst(this.width * 0.5, this.height * 0.4, '#ffde3b', 32);
      if (this.cb.onFever) this.cb.onFever();
      return true;
    }

    handleLanePress(lane) {
      if (lane < 0 || lane > 3) return;
      this.laneHeld[lane] = true;
      this.receptorFlash[lane] = 1.0;

      if (this.mode !== 'playing' || this.settings.botplay || !this.chart) return;
      if (this.settings.hitSound) window.FangAudio.playHitTick();

      const songTime = this._getEffectiveTimeMs();
      let bestNote = null;
      let bestSignedDiff = 0;
      let bestAbs = Infinity;

      for (const n of this.chart.notes) {
        if (n.side !== 'player' || n.hit || n.missed || n.lane !== lane) continue;
        const signed = songTime - n.time; // negative = early, positive = late
        const abs = Math.abs(signed);
        const windowMax = n.noteType === 'mine' ? 88 : JUDGE.SHIT;
        if (abs <= windowMax && abs < bestAbs) {
          bestAbs = abs;
          bestSignedDiff = signed;
          bestNote = n;
        }
      }

      if (bestNote) {
        if (bestNote.noteType === 'mine') {
          this._hitMine(bestNote);
        } else {
          this._hitPlayerNote(bestNote, bestAbs, bestSignedDiff);
        }
      } else if (!this.settings.ghostTap) {
        this._registerMiss(lane, true);
      }
    }

    handleLaneRelease(lane) {
      if (lane < 0 || lane > 3) return;
      this.laneHeld[lane] = false;
    }

    _getEffectiveTimeMs() {
      return window.FangAudio.getSongTimeMs() + this.settings.offsetMs;
    }

    _hitMine(note) {
      note.hit = true;
      this.counts.minesHit++;
      this.counts.miss++;
      this.combo = 0;
      this.health = Math.max(0, this.health - 0.14);
      this.playerPose = 'miss';
      this.playerPoseTimer = 1.0;
      this.screenShake = 14;
      window.FangAudio.playMineBoom();

      const l = this._getLayout();
      this._spawnBurst(l.playerX + note.lane * l.spacing, l.receptorY, '#ff2e5f', 24);
      this.popups.push({
        text: 'BOOM!',
        color: '#ff2e5f',
        x: l.playerX + l.spacing * 1.5,
        y: l.receptorY + (this.settings.downscroll ? -92 : 98),
        vy: -30,
        life: 0.7,
        maxLife: 0.7,
        scale: 1.35,
      });

      if ((this.health <= 0 || this.modifiers.suddenDeath) && !this.modifiers.noFail && !this.settings.botplay) {
        this._finishSong(false);
      }
    }

    _hitPlayerNote(note, absDiff, signedDiff = 0) {
      note.hit = true;
      if (note.sustain > 80) note.sustainHeld = true;

      const isGold = note.noteType === 'gold';
      let judge = 'SHIT';
      let color = '#ff944d';
      let baseScore = 50;
      let healthGain = 0.008;
      let feverGain = 2;

      if (absDiff <= JUDGE.SICK) {
        judge = isGold ? 'GOLD!!' : 'SICK!!';
        color = isGold ? '#ffde3b' : '#00e5ff';
        baseScore = 350;
        healthGain = 0.032;
        feverGain = 7;
        this.counts.sick++;
      } else if (absDiff <= JUDGE.GOOD) {
        judge = 'GOOD!';
        color = isGold ? '#ffde3b' : '#76ff33';
        baseScore = 200;
        healthGain = 0.022;
        feverGain = 4.5;
        this.counts.good++;
      } else if (absDiff <= JUDGE.BAD) {
        judge = 'BAD';
        color = '#ffde3b';
        baseScore = 100;
        healthGain = 0.005;
        feverGain = 2;
        this.counts.bad++;
      } else {
        this.counts.shit++;
      }

      if (isGold) {
        this.counts.goldsHit++;
        baseScore += 250;
        feverGain += 12;
        healthGain += 0.02;
        window.FangAudio.playGoldChime();
      }

      this.combo++;
      this.comboBounce = 1.0;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      const rateBonus = this.modifiers.playbackRate > 1.0 ? 1 + (this.modifiers.playbackRate - 1) * 0.6 : 1.0;
      const mult = (this.feverActive ? 2 : 1) * (1 + Math.min(0.5, this.combo * 0.01)) * rateBonus;
      this.score += Math.round(baseScore * mult);
      this.health = Math.min(1, this.health + healthGain);

      if (!this.feverActive) {
        this.feverCharge = Math.min(100, this.feverCharge + feverGain);
      }

      // Early / Late timing tag
      if (this.settings.showTiming) {
        const ms = Math.round(signedDiff);
        if (Math.abs(ms) <= 12) {
          this.lastTimingTag = 'PERFECT 0ms';
          this.lastTimingColor = '#00e5ff';
        } else if (ms < 0) {
          this.lastTimingTag = `EARLY ${ms}ms`;
          this.lastTimingColor = '#ffde3b';
        } else {
          this.lastTimingTag = `LATE +${ms}ms`;
          this.lastTimingColor = '#ff8a3d';
        }
        this.lastTimingAlpha = 1.0;
      }

      const poses = ['left', 'down', 'up', 'right'];
      const psychSing = ['singLEFT', 'singDOWN', 'singUP', 'singRIGHT'];
      const altSuf = note.altAnim ? '-alt' : '';
      this.playerPose = poses[note.lane];
      const plySingSec = ((this.song.playerSprite?.atlas?.singDuration || 4.0) * (60 / (this.liveBpmOverride || this.song.bpm))) * 0.25;
      this.playerPoseTimer = Math.max(0.5, plySingSec);

      if (!note.noAnim && !this.customNoteNoAnim.has(note.fnfNoteType)) {
        if (note.gfNote && this.song.gfSprite) {
          this.song.gfSprite.play(psychSing[note.lane] + altSuf, true);
        } else if (this.song.playerSprite) {
          this.song.playerSprite.play(psychSing[note.lane] + altSuf, true);
        }
      }
      this._luaCallAll('goodNoteHit', 0, note.lane, note.fnfNoteType || '', note.sustain > 0);
      if (this.useCustomAudio) window.FangAudio.setPlayerVocalMuted(false);

      if (!this.useCustomAudio) {
        window.FangAudio.playVocalNote(true, note.lane, Math.max(180, note.sustain || 190), note.pitch);
      }

      const layout = this._getLayout();
      const colors = this._getLaneColors();
      const rx = layout.playerX + note.lane * layout.spacing;
      this._spawnBurst(rx, layout.receptorY, isGold ? '#ffde3b' : colors[note.lane], isGold ? 20 : absDiff <= JUDGE.SICK ? 14 : 7);

      this.popups.push({
        text: judge,
        color,
        x: layout.playerX + layout.spacing * 1.5,
        y: layout.receptorY + (this.settings.downscroll ? -92 : 98),
        vy: this.settings.downscroll ? -38 : 34,
        life: 0.55,
        maxLife: 0.55,
        scale: isGold ? 1.32 : absDiff <= JUDGE.SICK ? 1.2 : 1.0,
      });

      if (absDiff <= JUDGE.SICK) this.screenShake = Math.max(this.screenShake, 2.5);
    }

    _registerMiss(lane, ghostPenalty = false) {
      this.counts.miss++;
      this.combo = 0;
      this.health = Math.max(0, this.health - (ghostPenalty ? 0.032 : 0.055));
      this.playerPose = 'miss';
      this.playerPoseTimer = 1.0;
      if (this.song.playerSprite) {
        const missAnim = ['singLEFTmiss', 'singDOWNmiss', 'singUPmiss', 'singRIGHTmiss'][lane] || 'miss';
        this.song.playerSprite.play(missAnim, true);
      }
      this._luaCallAll('noteMiss', 0, lane, '', false);
      if (this.useCustomAudio) window.FangAudio.setPlayerVocalMuted(true);
      this.screenShake = Math.max(this.screenShake, 5);
      window.FangAudio.playMissBuzz();

      const layout = this._getLayout();
      this.popups.push({
        text: 'MISS',
        color: '#ff4455',
        x: layout.playerX + layout.spacing * 1.5,
        y: layout.receptorY + (this.settings.downscroll ? -92 : 98),
        vy: 30,
        life: 0.55,
        maxLife: 0.55,
        scale: 1.0,
      });

      if ((this.health <= 0 || this.modifiers.suddenDeath) && !this.modifiers.noFail && !this.settings.botplay) {
        this._finishSong(false);
      }
    }

    _finishSong(cleared) {
      window.FangAudio.stop();
      this.mode = 'results';
      const acc = this._calcAccuracy();
      const rank = this._calcRank(acc, cleared);
      if (this.cb.onResults) {
        this.cb.onResults({
          cleared,
          song: this.song,
          difficulty: this.difficulty,
          score: this.score,
          maxCombo: this.maxCombo,
          accuracy: acc,
          rank,
          counts: { ...this.counts },
          playbackRate: this.modifiers.playbackRate,
          feverUsed: this.feverActivatedCount,
        });
      }
    }

    _calcAccuracy() {
      const total = this.counts.sick + this.counts.good + this.counts.bad + this.counts.shit + this.counts.miss;
      if (total === 0) return 100;
      const weighted =
        this.counts.sick * 1.0 +
        this.counts.good * 0.78 +
        this.counts.bad * 0.42 +
        this.counts.shit * 0.15;
      return (weighted / total) * 100;
    }

    _calcRank(acc, cleared = true) {
      if (!cleared) return 'F';
      if (acc >= 98 && this.counts.miss === 0) return 'S+';
      if (acc >= 93) return 'S';
      if (acc >= 85) return 'A';
      if (acc >= 75) return 'B';
      if (acc >= 60) return 'C';
      return 'D';
    }

    update(dt, timeSec) {
      this.beatPulse = Math.max(0, this.beatPulse - dt * 3.8);
      this.playerPoseTimer = Math.max(0, this.playerPoseTimer - dt * 1.4);
      this.oppPoseTimer = Math.max(0, this.oppPoseTimer - dt * 1.4);
      this.gfPoseTimer = Math.max(0, this.gfPoseTimer - dt * 1.4);
      this.screenShake = Math.max(0, this.screenShake - dt * 22);
      this.camZoomBoost = Math.max(0, this.camZoomBoost - dt * 0.45);
      this.flashAlpha = Math.max(0, this.flashAlpha - dt * 1.8);
      this.comboBounce = Math.max(0, this.comboBounce - dt * 6);
      this.lastTimingAlpha = Math.max(0, this.lastTimingAlpha - dt * 1.5);
      for (let i = 0; i < 4; i++) {
        this.receptorFlash[i] = Math.max(0, this.receptorFlash[i] - dt * 6);
        this.oppReceptorFlash[i] = Math.max(0, this.oppReceptorFlash[i] - dt * 6);
      }

      if (this.mode === 'title') {
        const beatDur = 60 / this.song.bpm;
        const bIdx = Math.floor(timeSec / beatDur);
        if (bIdx !== this.lastBeatIndex) {
          this.lastBeatIndex = bIdx;
          this.beatPulse = 0.85;
        }
        return;
      }

      if (this.mode === 'countdown') {
        this.countdownTimer -= dt;
        if (this.countdownTimer <= 0) {
          this.countdownValue--;
          this.beatPulse = 1.0;
          if (this.countdownValue >= 0) {
            window.FangAudio.playCountdownTick(this.countdownValue);
            this.countdownTimer = 0.54;
          } else {
            this.mode = 'playing';
            window.FangAudio.startSong(
              {
                bpm: this.song.bpm,
                durationMs: this.chart.durationMs,
                synthStyle: this.song.synthStyle,
                chords: this.song.chords,
              },
              this.useCustomAudio,
              0,
              this.modifiers.playbackRate,
              this.modifiers.metronome
            );
            this._luaCallAll('onSongStart');
          }
        }
        return;
      }

      if (this.mode !== 'playing' || !this.chart) return;

      const songTime = this._getEffectiveTimeMs();
      // Mid-song BPM change support (PsychEngine)
      let currentBpm = this.liveBpmOverride || this.song.bpm;
      if (!this.liveBpmOverride && this.chart.bpmChanges && this.chart.bpmChanges.length) {
        for (const bc of this.chart.bpmChanges) {
          if (songTime >= bc.time) currentBpm = bc.bpm;
          else break;
        }
      }
      const beatMs = 60000 / currentBpm;
      const stepMs = beatMs / 4;
      const stepIdx = Math.floor(songTime / stepMs);
      if (stepIdx !== this.lastStepIndex && songTime >= 0) {
        this.lastStepIndex = stepIdx;
        this._luaCallAll('onStepHit');
        this._hxCallAll('stepHit', stepIdx);
      }
      const beatIdx = Math.floor(songTime / beatMs);
      if (beatIdx !== this.lastBeatIndex && songTime >= 0) {
        this.lastBeatIndex = beatIdx;
        this.beatPulse = this.feverActive ? 1.1 : 0.85;
        // Characters dance on even beats unless they use danceLeft/danceRight pairs
        if (this.song.gfSprite && this.gfPoseTimer <= 0.05) {
          const usesPairs = this.song.gfSprite.usesDancePairs ? this.song.gfSprite.usesDancePairs() : false;
          const interval = usesPairs ? Math.max(1, this.gfSpeed) : Math.max(2, this.gfSpeed * 2);
          if (beatIdx % interval === 0) {
            this.gfDanceLeft = !this.gfDanceLeft;
            this.song.gfSprite.dance(this.gfDanceLeft);
          }
        }
        if (this.song.playerSprite && this.playerPoseTimer <= 0.05 && beatIdx % 2 === 0) {
          this.song.playerSprite.dance(beatIdx % 4 === 0);
        }
        if (this.song.oppSprite && this.oppPoseTimer <= 0.05 && beatIdx % 2 === 0) {
          this.song.oppSprite.dance(beatIdx % 4 === 0);
        }
        this._luaCallAll('onBeatHit');
        this._hxCallAll('beatHit', beatIdx);
      }

      // Update active Lua tweens, timers, onUpdate hook & animated sprites
      this._updateTweens(dt);
      this._updateLuaTimers(dt);
      if (this._hxTweens && this._hxTweens.length) {
        for (let i = this._hxTweens.length - 1; i >= 0; i--) {
          const tw = this._hxTweens[i];
          if (tw.canceled) { this._hxTweens.splice(i, 1); continue; }
          tw.t += dt;
          const p = Math.min(1, tw.t / tw.dur);
          for (const k of tw.keys) {
            tw.target[k] = tw.from[k] + (tw.props[k] - tw.from[k]) * p;
          }
          if (tw.onUpdate) tw.onUpdate();
          if (p >= 1) {
            if (tw.type === 4) {
              for (const k of tw.keys) {
                const tmp = tw.from[k]; tw.from[k] = tw.props[k]; tw.props[k] = tmp;
              }
              tw.t = 0;
            } else {
              this._hxTweens.splice(i, 1);
            }
          }
        }
      }
      this._luaCallAll('onUpdate', dt);
      this._hxCallAll('update', dt);
      this._hxCallAll('postUpdate', dt);
      this.luaSprites.forEach((sp) => {
        if (!sp.animated || !sp.anims || !sp.curAnim) return;
        const a = sp.anims[sp.curAnim];
        if (!a || !a.frames || a.frames.length <= 1) return;
        sp.timer += dt;
        const fd = 1 / (a.fps || 24);
        if (sp.timer >= fd) {
          const adv = Math.floor(sp.timer / fd);
          sp.timer -= adv * fd;
          if (a.loop) sp.frameIdx = (sp.frameIdx + adv) % a.frames.length;
          else sp.frameIdx = Math.min(a.frames.length - 1, sp.frameIdx + adv);
        }
      });

      // Fire PsychEngine Events on exact timestamp
      if (this.chart.events && this.chart.events.length) {
        for (const ev of this.chart.events) {
          if (ev.fired || songTime < ev.time) continue;
          ev.fired = true;
          this._executePsychEvent(ev);
        }
      }

      // Advance custom FNF Sparrow sprite animations (no longer forcibly resets idle!)
      if (this.song.playerSprite) {
        this.song.playerSprite.update(dt);
      }
      if (this.song.oppSprite) {
        this.song.oppSprite.update(dt);
      }
      if (this.song.gfSprite) {
        this.song.gfSprite.update(dt);
      }

      if (this.feverActive) {
        this.feverTimer -= dt;
        this.feverCharge = Math.max(0, (this.feverTimer / 8.0) * 100);
        if (this.feverTimer <= 0) {
          this.feverActive = false;
          this.feverCharge = 0;
        }
      }

      let activeOppSing = false;
      let activePlayerSing = false;
      const poses = ['left', 'down', 'up', 'right'];
      const psychSing = ['singLEFT', 'singDOWN', 'singUP', 'singRIGHT'];
      const colors = this._getLaneColors();

      for (const n of this.chart.notes) {
        if (n.side === 'opp') {
          if (!n.hit && songTime >= n.time) {
            n.hit = true;
            this.oppPose = poses[n.lane];
            const oppSingSec = ((this.song.oppSprite?.atlas?.singDuration || 4.0) * (60 / currentBpm)) * 0.25;
            this.oppPoseTimer = Math.max(0.5, oppSingSec);
            this.oppReceptorFlash[n.lane] = 1.0;
            if (!n.noAnim && !this.customNoteNoAnim.has(n.fnfNoteType)) {
              const altSuf = n.altAnim ? '-alt' : '';
              if (n.gfNote && this.song.gfSprite) {
                this.song.gfSprite.play(psychSing[n.lane] + altSuf, true);
              } else if (this.song.oppSprite) {
                this.song.oppSprite.play(psychSing[n.lane] + altSuf, true);
              }
            }
            activeOppSing = true;
            this._luaCallAll('opponentNoteHit', 0, n.lane, n.fnfNoteType || '', n.sustain > 0);
        this._hxCallAll('onDadHit', { note: n, lane: n.lane, sustain: n.sustain > 0 });
            if (!this.useCustomAudio) {
              window.FangAudio.playVocalNote(false, n.lane, Math.max(180, n.sustain || 190), n.pitch);
            }
            const l = this._getLayout();
            this._spawnBurst(l.oppX + n.lane * l.spacing, l.receptorY, colors[n.lane], 5);
          }
          if (n.hit && n.sustain > 0 && songTime <= n.time + n.sustain) {
            activeOppSing = true;
            this.oppPoseTimer = Math.max(this.oppPoseTimer, 0.55);
          }
        } else {
          // Hazard mines are safe if passed without hitting!
          if (n.noteType === 'mine') {
            if (!n.hit && !n.missed && songTime > n.time + 95) {
              n.missed = true; // safely dodged!
            }
            continue;
          }

          if (this.settings.botplay && !n.hit && songTime >= n.time) {
            this.receptorFlash[n.lane] = 1.0;
            this._hitPlayerNote(n, 0, 0);
          }

          if (!n.hit && !n.missed && songTime > n.time + JUDGE.SHIT) {
            n.missed = true;
            this._registerMiss(n.lane, false);
            if (this.mode !== 'playing') return;
          }

          if (n.hit && n.sustain > 80 && !n.sustainComplete) {
            const holding = this.settings.botplay || this.laneHeld[n.lane];
            if (songTime <= n.time + n.sustain) {
              if (holding) {
                activePlayerSing = true;
                this.playerPoseTimer = Math.max(this.playerPoseTimer, 0.55);
                this.score += Math.round(140 * dt * (this.feverActive ? 2 : 1));
                this.health = Math.min(1, this.health + 0.028 * dt);
              }
            } else {
              n.sustainComplete = true;
            }
          }
        }
      }

      // Section-based camera tracking from PsychEngine chart (mustHitSection + gfSection)
      let targetFocus = activePlayerSing && !activeOppSing ? 1 : activeOppSing && !activePlayerSing ? -1 : 0;
      let targetIsGf = false;
      if (this.cameraOverrideFocus !== null) {
        targetFocus = this.cameraOverrideFocus;
      } else if (this.chart.sectionFocus && this.chart.sectionFocus.length) {
        const sf = this.chart.sectionFocus.find((s) => songTime >= s.startMs && songTime < s.endMs);
        if (sf) {
          targetIsGf = Boolean(sf.gfSection);
          targetFocus = sf.gfSection ? 0 : (sf.mustHit ? 1 : -1);
        }
      }
      this.cameraFocus += (targetFocus - this.cameraFocus) * Math.min(1, dt * 4.5);

      // True world-space camera lerp using ACTUAL character positions + midpoints + camera_position
      if (this.song.stageData) {
        const sd = this.song.stageData;
        const getCharMid = (sprite, cp, fallbackW, fallbackH) => {
          const s = sprite?.atlas?.scale || 1.0;
          const mw = (sprite?.atlas?.refWidth || fallbackW) * s * 0.5;
          const mh = (sprite?.atlas?.refHeight || fallbackH) * s * 0.5;
          return [cp.x + mw, cp.y + mh];
        };

        // Subtle directional camera offset for Codename Engine stages (matches stage_cammovement.hx)
        const dirOffset = (pose) => {
          if (!sd.isCodenameStage) return [0, 0];
          if (pose === 'left') return [-60, 0];
          if (pose === 'right') return [60, 0];
          if (pose === 'up') return [0, -60];
          if (pose === 'down') return [0, 60];
          return [0, 0];
        };

        let wx, wy;
        if (this.cameraOverrideWorld) {
          wx = this.cameraOverrideWorld.x;
          wy = this.cameraOverrideWorld.y;
        } else if (sd.isCodenameStage && this.cnCam) {
          // Exact Codename Engine camera follow using character midpoint + XML camx/camy + .hx cameraOffset + stage_cammovement.hx
          const curTarget = this.cnCam.target;
          const hxOffs = sd.charCamOffsets || { bf: [0, 0], dad: [0, 0], gf: [0, 0] };
          if (curTarget === 2 && this.song.gfSprite) {
            const [gx, gy] = getCharMid(this.song.gfSprite, this.charProps.gf, 420, 480);
            const gCam = this.song.gfSprite?.atlas?.cameraPosition || [0, 0];
            wx = gx + gCam[0] + hxOffs.gf[0];
            wy = gy + gCam[1] + hxOffs.gf[1];
          } else if (curTarget === 1) {
            const [bx, by] = getCharMid(this.song.playerSprite, this.charProps.boyfriend, 400, 450);
            const pCam = this.song.playerSprite?.atlas?.cameraPosition || [0, 0];
            const [dx, dy] = this.playerPoseTimer > 0.1 ? dirOffset(this.playerPose) : [0, 0];
            wx = bx + pCam[0] + hxOffs.bf[0] + dx;
            wy = by + pCam[1] + hxOffs.bf[1] + dy;
          } else {
            const [ox, oy] = getCharMid(this.song.oppSprite, this.charProps.dad, 400, 450);
            const oCam = this.song.oppSprite?.atlas?.cameraPosition || [0, 0];
            const [dx, dy] = this.oppPoseTimer > 0.1 ? dirOffset(this.oppPose) : [0, 0];
            wx = ox + oCam[0] + hxOffs.dad[0] + dx;
            wy = oy + oCam[1] + hxOffs.dad[1] + dy;
          }
          // Exact stage_camzooming.hx per-frame zoom lerp
          const stageZoom = curTarget === 1 ? this.cnCam.bfZoom : curTarget === 2 ? this.cnCam.gfZoom : this.cnCam.dadZoom;
          const targetZoom = Math.max(0.05, (stageZoom > 0 ? stageZoom : this.cnCam.defaultZoom) + (this.cnCam.zoomOffset || 0));
          if (this.cnCam.snapZoom) {
            this.luaCamZoom = targetZoom;
            this.cnCam.snapZoom = false;
          } else {
            const zl = 1 - Math.pow(1 - 0.05, dt * 60);
            this.luaCamZoom = (this.luaCamZoom ?? targetZoom) + (targetZoom - (this.luaCamZoom ?? targetZoom)) * zl;
          }
        } else if (targetIsGf) {
          const [gx, gy] = getCharMid(this.song.gfSprite, this.charProps.gf, 420, 480);
          const gCam = this.song.gfSprite?.atlas?.cameraPosition || [0, 0];
          wx = gx + sd.cameraGirlfriend[0] + gCam[0];
          wy = gy + sd.cameraGirlfriend[1] + gCam[1];
        } else if (targetFocus >= 0.2) {
          const [bx, by] = getCharMid(this.song.playerSprite, this.charProps.boyfriend, 400, 450);
          const pCam = this.song.playerSprite?.atlas?.cameraPosition || [0, 0];
          wx = bx - 100 - sd.cameraBoyfriend[0] - pCam[0];
          wy = by - 40 + sd.cameraBoyfriend[1] + pCam[1];
        } else {
          const [ox, oy] = getCharMid(this.song.oppSprite, this.charProps.dad, 400, 450);
          const oCam = this.song.oppSprite?.atlas?.cameraPosition || [0, 0];
          wx = ox + 120 + sd.cameraOpponent[0] + oCam[0];
          wy = oy - 40 + sd.cameraOpponent[1] + oCam[1];
        }
        const camLerp = sd.isCodenameStage
          ? (1 - Math.pow(1 - 0.04, dt * 60))
          : Math.min(1, dt * 3.0 * (sd.cameraSpeed || 1.0));
        this.camWorldX += (wx - this.camWorldX) * camLerp;
        this.camWorldY += (wy - this.camWorldY) * camLerp;
      }

      for (let i = this.particles.length - 1; i >= 0; i--) {
        const pt = this.particles[i];
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.vy += 320 * dt;
        pt.life -= dt;
        if (pt.life <= 0) this.particles.splice(i, 1);
      }

      for (let i = this.popups.length - 1; i >= 0; i--) {
        const p = this.popups[i];
        p.y += p.vy * dt;
        p.life -= dt;
        if (p.life <= 0) this.popups.splice(i, 1);
      }

      // End song when the ACTUAL audio duration finishes (PsychEngine charts often have long empty trailing sections!)
      const activeDurationMs = (this.useCustomAudio && window.FangAudio.songDuration > 1000)
        ? window.FangAudio.songDuration
        : this.chart.durationMs;
      if (songTime >= activeDurationMs + 350) {
        this._finishSong(true);
        return;
      }

      this._pushHud();
    }

    _hxCallAll(fnName, ...args) {
      if (!this.hxRuntimes || !this.hxRuntimes.length) return;
      for (const rt of this.hxRuntimes) rt.call(fnName, ...args);
    }

    _initCodenameHScript() {
      this.hxRuntimes = [];
      if (!window.FangHScript || !Array.isArray(this.song.hxScripts) || !this.song.hxScripts.length) return;
      const self = this;

      const makeDummy = () => {
        const obj = {
          alpha: 1, x: 0, y: 0, angle: 0, visible: true,
          scale: { x: 1, y: 1, set(sx, sy) { this.x = sx; this.y = sy ?? sx; } },
          scrollFactor: { x: 1, y: 1, set(sx, sy) { this.x = sx; this.y = sy ?? sx; } },
          origin: {
          x: 0, y: 0,
          set(ox, oy) { this.x = Number(ox) || 0; this.y = Number(oy ?? ox) || 0; sp.originX = this.x; sp.originY = this.y; },
        },
          skew: { x: 0, y: 0, set(sx, sy) { this.x = sx; this.y = sy ?? sx; } },
          cameraOffset: { x: 0, y: 0 },
          members: [],
          addShader() {},
          updateHitbox() {},
          setGraphicSize() {},
          makeSolid(sw, sh, col) {
            this._isSolid = true;
            this.color = col;
            this.scale.x = sw || 1;
            this.scale.y = sh || 1;
            return this;
          },
        };
        return obj;
      };

      const wrapChar = (key) => ({
        get alpha() { return self.charProps[key]?.alpha ?? 1; },
        set alpha(v) { if (self.charProps[key]) self.charProps[key].alpha = Math.max(0, Math.min(1, Number(v) || 0)); },
        get x() { return self.charProps[key]?.x ?? 0; },
        set x(v) { if (self.charProps[key]) self.charProps[key].x = Number(v) || 0; },
        get y() { return self.charProps[key]?.y ?? 0; },
        set y(v) { if (self.charProps[key]) self.charProps[key].y = Number(v) || 0; },
        cameraOffset: {
          get x() { return self.song.stageData?.charCamOffsets?.[key === 'boyfriend' ? 'bf' : key]?.[0] ?? 0; },
          set x(v) {
            if (!self.song.stageData) return;
            self.song.stageData.charCamOffsets ||= { bf: [0, 0], dad: [0, 0], gf: [0, 0] };
            self.song.stageData.charCamOffsets[key === 'boyfriend' ? 'bf' : key][0] = Number(v) || 0;
          },
          get y() { return self.song.stageData?.charCamOffsets?.[key === 'boyfriend' ? 'bf' : key]?.[1] ?? 0; },
          set y(v) {
            if (!self.song.stageData) return;
            self.song.stageData.charCamOffsets ||= { bf: [0, 0], dad: [0, 0], gf: [0, 0] };
            self.song.stageData.charCamOffsets[key === 'boyfriend' ? 'bf' : key][1] = Number(v) || 0;
          },
        },
        getCameraPosition() {
          const s = key === 'boyfriend' ? self.song.playerSprite : key === 'gf' ? self.song.gfSprite : self.song.oppSprite;
          const sc = s?.atlas?.scale || 1;
          const cp = self.charProps[key] || { x: 0, y: 0 };
          const cam = s?.atlas?.cameraPosition || [0, 0];
          return { x: cp.x + (s?.atlas?.refWidth || 400) * sc * 0.5 + cam[0], y: cp.y + (s?.atlas?.refHeight || 450) * sc * 0.5 + cam[1] };
        },
      });

      const wrapSprite = (sp) => ({
        get alpha() { return sp.alpha; },
        set alpha(v) { sp.alpha = Math.max(0, Math.min(1, Number(v) || 0)); },
        get x() { return sp.x; },
        set x(v) { sp.x = Number(v) || 0; },
        get y() { return sp.y; },
        set y(v) { sp.y = Number(v) || 0; },
        get visible() { return sp.visible; },
        set visible(v) { sp.visible = Boolean(v); },
        get blend() { return sp.blendMode; },
        set blend(v) { sp.blendMode = v || 'source-over'; },
        get camera() { return sp.camera; },
        set camera(v) { sp.camera = v === camHUD ? 'hud' : 'game'; },
        scale: {
          get x() { return sp.scaleX; },
          set x(v) { sp.scaleX = Number(v) || 1; },
          get y() { return sp.scaleY; },
          set y(v) { sp.scaleY = Number(v) || 1; },
          set(sx, sy) { sp.scaleX = Number(sx) || 1; sp.scaleY = Number(sy ?? sx) || 1; },
        },
        skew: {
          get x() { return sp.skewX || 0; },
          set x(v) { sp.skewX = Number(v) || 0; },
          get y() { return sp.skewY || 0; },
          set y(v) { sp.skewY = Number(v) || 0; },
        },
        origin: {
          x: 0, y: 0,
          set(ox, oy) { this.x = Number(ox) || 0; this.y = Number(oy ?? ox) || 0; sp.originX = this.x; sp.originY = this.y; },
        },
        scrollFactor: {
          get x() { return sp.scrollX ?? 1; },
          set x(v) { sp.scrollX = Number(v) ?? 1; },
          get y() { return sp.scrollY ?? 1; },
          set y(v) { sp.scrollY = Number(v) ?? 1; },
          set(sx, sy) { sp.scrollX = Number(sx) ?? 1; sp.scrollY = Number(sy ?? sx) ?? 1; },
        },
        updateHitbox() {},
      });

      const camGame = {
        bgColor: 0, width: 1280, height: 720,
        get zoom() { return self.luaCamZoom ?? (self.song.stageData?.defaultZoom || 1); },
        set zoom(v) { self.luaCamZoom = Number(v) || 1; },
        get angle() { return self.luaCamAngle; },
        set angle(v) { self.luaCamAngle = Number(v) || 0; },
        scroll: {
          get x() { return self.camWorldX - 640; },
          set x(v) { self.camWorldX = (Number(v) || 0) + 640; },
          get y() { return self.camWorldY - 360; },
          set y(v) { self.camWorldY = (Number(v) || 0) + 360; },
          copyFrom(o) { if (o) { self.camWorldX = (o.x || 0) + 640; self.camWorldY = (o.y || 0) + 360; } },
          set(x, y) { self.camWorldX = (Number(x) || 0) + 640; self.camWorldY = (Number(y) || 0) + 360; },
        },
        addShader() {},
      };
      const camHUD = {
        get alpha() { return self.luaHudAlpha; },
        set alpha(v) { self.luaHudAlpha = Math.max(0, Math.min(1, Number(v) || 0)); },
        get zoom() { return self.luaHudZoom; },
        set zoom(v) { self.luaHudZoom = Number(v) || 1; },
        get angle() { return self.luaHudAngle; },
        set angle(v) { self.luaHudAngle = Number(v) || 0; },
      };

      const makeEase = (name) => String(name || 'linear').toLowerCase();
      const FlxEase = new Proxy({}, { get: (_, p) => makeEase(p) });
      const BlendMode = { ADD: 'lighter', SCREEN: 'screen', MULTIPLY: 'multiply', OVERLAY: 'overlay', NORMAL: 'source-over', DARKEN: 'darken', LIGHTEN: 'lighten' };
      const FlxMath = { bound: (v, lo, hi) => Math.max(lo, Math.min(hi, v)), lerp: (a, b, t) => a + (b - a) * t };

      const hxTweens = [];
      self._hxTweens = hxTweens;
      const FlxTween = {
        tween(target, props, dur, opts) {
          if (!target || !props) return { cancel() {} };
          const keys = Object.keys(props);
          const from = {};
          keys.forEach((k) => { from[k] = Number(target[k]) || 0; });
          const tw = { target, props, from, keys, t: 0, dur: Math.max(0.01, Number(dur) || 0.25), type: opts?.type || 0, canceled: false, cancel() { this.canceled = true; } };
          hxTweens.push(tw);
          return tw;
        },
        num(fromVal, toVal, dur, opts, onUpdate) {
          const obj = { v: fromVal };
          const tw = { target: obj, props: { v: toVal }, from: { v: fromVal }, keys: ['v'], t: 0, dur: Math.max(0.01, Number(dur) || 0.25), type: opts?.type || 0, onUpdate: () => onUpdate && onUpdate(obj.v), canceled: false, cancel() { this.canceled = true; } };
          hxTweens.push(tw);
          return tw;
        },
      };

      const modchartManager = {
        addModifier() {},
        set(name, _beat, val, player) {
          const idx = player === 1 ? 1 : 0;
          if (self.modchart[idx] && name in self.modchart[idx]) self.modchart[idx][name] = Number(val) || 0;
        },
        ease(name, _beat, len, val, _ease, player) {
          const idx = player === 1 ? 1 : 0;
          if (self.modchart[idx] && name in self.modchart[idx]) {
            const bpm = self.liveBpmOverride || self.song.bpm || 120;
            const dur = Math.max(0.05, (Number(len) || 4) * (60 / bpm));
            FlxTween.tween(self.modchart[idx], { [name]: Number(val) || 0 }, dur, {});
          }
        },
      };

      const api = {
        camGame, camHUD,
        bgCam: camGame,
        bf: wrapChar('boyfriend'),
        boyfriend: wrapChar('boyfriend'),
        dad: wrapChar('dad'),
        gf: wrapChar('gf'),
        girlfriend: wrapChar('gf'),
        health: 0.5,
        FlxG: { camera: camGame, cameras: { remove() {}, add() {} }, game: { addShader() {} }, random: { float: (a, b) => a + Math.random() * (b - a) } },
        PlayState: { instance: { add() {} }, chartingMode: false },
        Options: { gameplayShaders: true, downscroll: Boolean(self.settings.downscroll), camZoomOnBeat: true },
        Conductor: {
          get crochet() { return 60000 / (self.liveBpmOverride || self.song.bpm || 120); },
          get stepCrochet() { return 60000 / (self.liveBpmOverride || self.song.bpm || 120) / 4; },
        },
        FlxTween, FlxEase, BlendMode, FlxMath,
        FlxCamera: function () {
          const cam = makeDummy();
          if (self.webglWorld && self.webglWorld.ready) {
            cam._glCam = self.webglWorld.createCamera(`cam_${self.webglWorld.cameras.size}`);
          }
          return cam;
        },
        FunkinSprite: function () { return makeDummy(); },
        CustomShader: function (name) {
          if (name === 'bloom') return { get size() { return self.fx.bloom; }, set size(v) { self.fx.bloom = Math.max(0, Math.min(12, Number(v) || 0)); }, brightness: 1, directions: 8, quality: 4 };
          if (name === 'warp') return { get distortion() { return self.fx.warp; }, set distortion(v) { self.fx.warp = Math.max(-3, Math.min(3, Number(v) || 0)); } };
          if (name === 'radial') return { center: [0.5, 0.5], get blur() { return self.fx.radial; }, set blur(v) { self.fx.radial = Math.max(0, Math.min(0.2, Number(v) || 0)); } };
          if (name === 'heatwave') return { get strength() { return self.fx.heatwave; }, set strength(v) { self.fx.heatwave = Math.max(0, Math.min(1.5, Number(v) || 0)); }, speed: 2, even: true, data: { time: { value: [] } } };
          const rawFrag = self.song.fragShaders?.[name];
          if (rawFrag && self.webglWorld && self.webglWorld.ready) {
            const compiled = self.webglWorld.registerCustomShader(rawFrag, name);
            if (compiled) {
              return new Proxy({ enabled: true, data: { time: { value: [] } } }, {
                get(t, p) { return p in compiled.values ? compiled.values[p] : t[p]; },
                set(t, p, v) {
                  if (p in compiled.values) compiled.values[p] = v;
                  else t[p] = v;
                  return true;
                },
              });
            }
          }
          return { tint: [], threshold: 0, gradientY: 0, gradientHeight: 0, strength: 0, speed: 0, even: true, distortion: 0, center: [0.5, 0.5], blur: 0, data: { time: { value: [] } } };
        },
        Type: { resolveClass: () => modchartManager, createInstance: () => modchartManager },
        Framerate: { debugMode: 0 },
        snowShader: { BRIGHT: 1, snowMeltRect: [], STARTING_LAYERS: 1, LAYERS: 1, flipY: false, cameraPosition: [0, 0] },
        snowShader2: { BRIGHT: 1, snowMeltRect: [], STARTING_LAYERS: 1, LAYERS: 1, flipY: false, cameraPosition: [0, 0] },
        snowSpeed: 1,
        insert() {},
        importScript() {},
        executeEvent(ev) {
          if (!ev || !ev.name) return;
          if (ev.name === 'Cinematic Bars') {
            self._fireEvent({ name: 'Codename FX', value1: 'bars', value2: JSON.stringify({ value: Number(ev.params?.[1]) || 0, durSec: 0.35 }) });
          }
        },
        strumLines: { members: [{ notes: [], forEach() {} }, { notes: [], forEach() {} }] },
        healthframe: makeDummy(), healthfill: makeDummy(), iconP1: makeDummy(), iconP2: makeDummy(),
        scoreTxt: makeDummy(), missesTxt: makeDummy(), accuracyTxt: makeDummy(),
        Math, String, Number, Array, Object,
      };

      // Expose every Codename stage layer sprite directly by its XML name
      self.luaSprites.forEach((sp, tag) => {
        api[tag] = wrapSprite(sp);
      });

      for (const sc of this.song.hxScripts) {
        const rt = window.FangHScript.createRuntime(sc.code, api);
        rt.call('create');
        rt.call('postCreate');
        this.hxRuntimes.push(rt);
      }
    }

    _initModLua() {
      if (!window.FangLua || !this.song.modAssets || !Array.isArray(this.song.modAssets.luaScripts)) return;
      const assets = this.song.modAssets;
      const self = this;

      const host = {
        getVar(name) {
          const bpm = self.liveBpmOverride || self.song.bpm || 120;
          const st = self._getEffectiveTimeMs();
          if (name === 'curBeat') return Math.max(0, self.lastBeatIndex);
          if (name === 'curStep') return Math.max(0, self.lastStepIndex);
          if (name === 'curSection') return Math.max(0, Math.floor(self.lastStepIndex / 16));
          if (name === 'curBpm') return bpm;
          if (name === 'crochet') return 60000 / bpm;
          if (name === 'stepCrochet') return 60000 / bpm / 4;
          if (name === 'songName') return self.song.title || '';
          if (name === 'songPos') return Math.max(0, st);
          if (name === 'scrollSpeed') return self.dynamicScrollSpeed || self.settings.scrollSpeed;
          if (name === 'defaultCamZoom') return self.song.stageData?.defaultZoom ?? 1.0;
          if (name === 'defaultBoyfriendX') return self.song.stageData?.boyfriend?.[0] ?? 770;
          if (name === 'defaultBoyfriendY') return self.song.stageData?.boyfriend?.[1] ?? 100;
          if (name === 'defaultOpponentX') return self.song.stageData?.opponent?.[0] ?? 100;
          if (name === 'defaultOpponentY') return self.song.stageData?.opponent?.[1] ?? 100;
          if (name === 'defaultGirlfriendX') return self.song.stageData?.girlfriend?.[0] ?? 400;
          if (name === 'defaultGirlfriendY') return self.song.stageData?.girlfriend?.[1] ?? 130;
          if (name.startsWith('defaultPlayerStrumY') || name.startsWith('defaultOpponentStrumY')) {
            return self._getLayout().receptorY;
          }
          if (name === 'lowQuality') return false;
          if (name === 'flashingLights') return true;
          if (name === 'cameraZoomOnBeat') return true;
          if (name === 'downscroll') return self.settings.downscroll;
          if (name === 'botPlay') return Boolean(self.settings.botplay);
          if (name === 'score') return self.score;
          if (name === 'misses') return self.counts.miss;
          if (name === 'combo') return self.combo;
          if (name === 'health') return self.health * 2; // PsychEngine uses 0..2 health range
          if (name === 'mustHitSection' || name === 'gfSection') {
            const sf = self.chart?.sectionFocus?.find((s) => st >= s.startMs && st < s.endMs);
            if (!sf) return false;
            return name === 'mustHitSection' ? Boolean(sf.mustHit) : Boolean(sf.gfSection);
          }
          return undefined;
        },
        callApi(fn, args) {
          if (fn === 'makeLuaSprite') {
            const [tag, imgName, x = 0, y = 0] = args;
            const sp = {
              tag: String(tag), x: Number(x) || 0, y: Number(y) || 0,
              scaleX: 1, scaleY: 1, scrollX: 1, scrollY: 1, alpha: 1, color: null, blendMode: 'source-over',
              camera: 'game', order: 1, animated: false, img: null, visible: false,
            };
            self.luaSprites.set(sp.tag, sp);
            assets.loadImage(imgName).then((img) => { if (img) sp.img = img; });
          } else if (fn === 'makeAnimatedLuaSprite') {
            const [tag, imgName, x = 0, y = 0] = args;
            const sp = {
              tag: String(tag), x: Number(x) || 0, y: Number(y) || 0,
              scaleX: 1, scaleY: 1, scrollX: 1, scrollY: 1, alpha: 1, color: null, blendMode: 'source-over',
              camera: 'game', order: 2, animated: true, img: null, xmlText: null, anims: {},
              pendingAnims: [], curAnim: null, frameIdx: 0, timer: 0, visible: false,
            };
            self.luaSprites.set(sp.tag, sp);
            assets.loadAnimatedSprite(imgName).then((res) => {
              if (!res) return;
              sp.img = res.img;
              sp.xmlText = res.xmlText;
              // Parse any animations queued before async load completed
              const parser = new DOMParser();
              const doc = parser.parseFromString(res.xmlText, 'application/xml');
              const subs = Array.from(doc.querySelectorAll('SubTexture')).map((el) => ({
                name: el.getAttribute('name') || '',
                x: Number(el.getAttribute('x')) || 0,
                y: Number(el.getAttribute('y')) || 0,
                w: Number(el.getAttribute('width')) || 0,
                h: Number(el.getAttribute('height')) || 0,
                frameX: Number(el.getAttribute('frameX')) || 0,
                frameY: Number(el.getAttribute('frameY')) || 0,
                rotated: el.getAttribute('rotated') === 'true',
              }));
              sp.pendingAnims.forEach(({ animName, prefix, fps, loop }) => {
                const pLow = String(prefix || '').toLowerCase();
                const frames = subs.filter((f) => f.name.toLowerCase().startsWith(pLow))
                  .sort((a, b) => a.name.localeCompare(b.name));
                if (frames.length) {
                  sp.anims[animName] = { frames, fps: Number(fps) || 24, loop: Boolean(loop) };
                  if (!sp.curAnim) sp.curAnim = animName;
                }
              });
            });
          } else if (fn === 'addAnimationByPrefix') {
            const [tag, animName, prefix, fps = 24, loop = false] = args;
            const sp = self.luaSprites.get(String(tag));
            if (sp && sp.animated) sp.pendingAnims.push({ animName: String(animName), prefix: String(prefix), fps, loop });
          } else if (fn === 'objectPlayAnimation' || fn === 'playAnim') {
            const [tag, animName, force = false] = args;
            const t = String(tag);
            if (t === 'boyfriend' || t === 'dad' || t === 'gf') {
              const sprite = t === 'boyfriend' ? self.song.playerSprite : t === 'dad' ? self.song.oppSprite : self.song.gfSprite;
              if (sprite) sprite.play(String(animName), Boolean(force));
              return;
            }
            const sp = self.luaSprites.get(t);
            if (sp && (force || sp.curAnim !== animName)) {
              sp.curAnim = String(animName);
              sp.frameIdx = 0;
              sp.timer = 0;
            }
          } else if (fn === 'characterPlayAnim') {
            const [charTag, animName, force = false] = args;
            const t = String(charTag).toLowerCase();
            const sprite = t === 'boyfriend' || t === 'bf' ? self.song.playerSprite : t === 'gf' ? self.song.gfSprite : self.song.oppSprite;
            if (sprite) sprite.play(String(animName), Boolean(force));
          } else if (fn === 'removeLuaSprite') {
            self.luaSprites.delete(String(args[0]));
          } else if (fn === 'setGraphicSize') {
            const [tag, w = 0, h = 0] = args;
            const sp = self.luaSprites.get(String(tag));
            if (sp && sp.img) {
              const nw = Number(w) || 0;
              const nh = Number(h) || 0;
              if (nw > 0 && nh > 0) { sp.scaleX = nw / sp.img.width; sp.scaleY = nh / sp.img.height; }
              else if (nw > 0) { const s = nw / sp.img.width; sp.scaleX = s; sp.scaleY = s; }
              else if (nh > 0) { const s = nh / sp.img.height; sp.scaleX = s; sp.scaleY = s; }
            }
          } else if (fn === 'addLuaSprite') {
            const [tag, front = false] = args;
            const sp = self.luaSprites.get(String(tag));
            if (sp) {
              sp.visible = true;
              if (front && sp.order < 15) sp.order = 16;
            }
          } else if (fn === 'scaleObject') {
            const [tag, sx = 1, sy = 1] = args;
            const sp = self.luaSprites.get(String(tag));
            if (sp) { sp.scaleX = Number(sx) || 1; sp.scaleY = Number(sy) || 1; }
          } else if (fn === 'setObjectCamera') {
            const [tag, cam = 'game'] = args;
            const c = String(cam).toLowerCase().includes('hud') ? 'hud' : 'game';
            const sp = self.luaSprites.get(String(tag));
            if (sp) sp.camera = c;
          } else if (fn === 'setScrollFactor') {
            const [tag, sx = 1, sy = 1] = args;
            const sp = self.luaSprites.get(String(tag));
            if (sp) { sp.scrollX = Number(sx); sp.scrollY = Number(sy); }
          } else if (fn === 'setBlendMode') {
            const [tag, mode = 'normal'] = args;
            const sp = self.luaSprites.get(String(tag));
            if (sp) {
              const m = String(mode).toLowerCase();
              sp.blendMode = m === 'add' ? 'lighter' : m === 'overlay' ? 'overlay' : m === 'multiply' ? 'multiply' : m === 'screen' ? 'screen' : 'source-over';
            }
          } else if (fn === 'setObjectOrder') {
            const [tag, order = 1] = args;
            const t = String(tag);
            const num = Number(order) || 1;
            if (t === 'boyfriend' || t === 'boyfriendGroup' || t === 'bfGroup') self.charProps.boyfriend.order = num;
            else if (t === 'dad' || t === 'dadGroup') self.charProps.dad.order = num;
            else if (t === 'gf' || t === 'gfGroup') self.charProps.gf.order = num;
            else {
              const sp = self.luaSprites.get(t);
              if (sp) sp.order = num;
            }
          } else if (fn === 'getCharacterX') {
            const who = String(args[0]).toLowerCase();
            if (who === 'boyfriend' || who === 'bf') return self.charProps.boyfriend.x;
            if (who === 'gf') return self.charProps.gf.x;
            return self.charProps.dad.x;
          } else if (fn === 'getCharacterY') {
            const who = String(args[0]).toLowerCase();
            if (who === 'boyfriend' || who === 'bf') return self.charProps.boyfriend.y;
            if (who === 'gf') return self.charProps.gf.y;
            return self.charProps.dad.y;
          } else if (fn === 'setCharacterX') {
            const [whoRaw, val] = args;
            const who = String(whoRaw).toLowerCase();
            const num = Number(val) || 0;
            if (who === 'boyfriend' || who === 'bf') self.charProps.boyfriend.x = num;
            else if (who === 'gf') self.charProps.gf.x = num;
            else self.charProps.dad.x = num;
          } else if (fn === 'setCharacterY') {
            const [whoRaw, val] = args;
            const who = String(whoRaw).toLowerCase();
            const num = Number(val) || 0;
            if (who === 'boyfriend' || who === 'bf') self.charProps.boyfriend.y = num;
            else if (who === 'gf') self.charProps.gf.y = num;
            else self.charProps.dad.y = num;
          } else if (fn === 'getPropertyFromGroup') {
            const [group, idx = 0, prop = ''] = args;
            if (group === 'unspawnNotes') {
              const n = self.chart?.notes?.[Number(idx)];
              if (!n) return undefined;
              if (prop === 'noteType') return n.fnfNoteType || '';
              if (prop === 'mustPress') return n.side === 'player';
              if (prop === 'isSustainNote') return n.sustain > 0;
              if (prop === 'noAnimation') return Boolean(n.noAnim);
            }
            return undefined;
          } else if (fn === 'setPropertyFromGroup') {
            const [group, idx = 0, prop = '', val] = args;
            if (group === 'unspawnNotes') {
              const n = self.chart?.notes?.[Number(idx)];
              if (!n) return;
              if (prop === 'noAnimation' && val) {
                n.noAnim = true;
                if (n.fnfNoteType) self.customNoteNoAnim.add(n.fnfNoteType);
              } else if (prop === 'texture' && val) {
                const texName = String(val);
                n.texture = texName;
                if (!self.noteAtlases.has(texName) && typeof assets.loadNoteAtlas === 'function') {
                  self.noteAtlases.set(texName, null); // mark loading
                  assets.loadNoteAtlas(texName).then((atlas) => {
                    self.noteAtlases.set(texName, atlas || null);
                  });
                }
              }
            }
          } else if (fn === 'makeLuaText') {
            const [tag, text = '', width = 0, x = 0, y = 0] = args;
            self.luaTexts.set(String(tag), {
              tag: String(tag), text: String(text), x: Number(x) || 0, y: Number(y) || 0,
              size: 20, color: '#ffffff', alpha: 1, visible: false,
            });
          } else if (fn === 'setTextString') {
            const tx = self.luaTexts.get(String(args[0]));
            if (tx) tx.text = String(args[1] ?? '');
          } else if (fn === 'setTextSize') {
            const tx = self.luaTexts.get(String(args[0]));
            if (tx) tx.size = Math.max(8, Number(args[1]) || 20);
          } else if (fn === 'setTextColor') {
            const tx = self.luaTexts.get(String(args[0]));
            if (tx && args[1]) tx.color = String(args[1]).startsWith('#') ? String(args[1]) : `#${args[1]}`;
          } else if (fn === 'addLuaText') {
            const tx = self.luaTexts.get(String(args[0]));
            if (tx) tx.visible = true;
          } else if (fn === 'removeLuaText') {
            self.luaTexts.delete(String(args[0]));
          } else if (fn === 'setProperty') {
            const [prop, val] = args;
            self._setLuaProp(String(prop), val);
          } else if (fn === 'getProperty') {
            return self._getLuaProp(String(args[0]));
          } else if (fn === 'doTweenAlpha') {
            const [tag, target, val, dur = 0.5, ease = 'linear'] = args;
            self._startTween(String(tag), String(target), 'alpha', Number(val), Number(dur), String(ease));
          } else if (fn === 'doTweenX') {
            const [tag, target, val, dur = 0.5, ease = 'linear'] = args;
            self._startTween(String(tag), String(target), 'x', Number(val), Number(dur), String(ease));
          } else if (fn === 'doTweenY') {
            const [tag, target, val, dur = 0.5, ease = 'linear'] = args;
            self._startTween(String(tag), String(target), 'y', Number(val), Number(dur), String(ease));
          } else if (fn === 'doTweenZoom') {
            const [tag, target, val, dur = 0.5, ease = 'linear'] = args;
            self._startTween(String(tag), String(target), 'zoom', Number(val), Number(dur), String(ease));
          } else if (fn === 'doTweenAngle') {
            const [tag, target, val, dur = 0.5, ease = 'linear'] = args;
            self._startTween(String(tag), String(target), 'angle', Number(val), Number(dur), String(ease));
          } else if (fn === 'doTweenColor') {
            const [tag, target, hex] = args;
            const t = String(target);
            const cleanHex = hex ? (String(hex).startsWith('#') ? String(hex) : `#${hex}`) : null;
            if (t === 'boyfriend' || t === 'dad' || t === 'gf') {
              self.charProps[t].color = cleanHex && cleanHex.toUpperCase() !== '#FFFFFF' ? cleanHex : null;
            } else {
              const sp = self.luaSprites.get(t);
              if (sp && cleanHex) sp.color = cleanHex;
            }
          } else if (fn === 'noteTweenAngle') {
            const [tag, noteIdx = 0, val = 0, dur = 0.25, ease = 'linear'] = args;
            const idx = Math.max(0, Math.min(7, Number(noteIdx) || 0));
            self._startTween(String(tag), `__noteAngle_${idx}`, 'angle', Number(val), Number(dur), String(ease));
          } else if (fn === 'noteTweenAlpha') {
            const [tag, noteIdx = 0, val = 1, dur = 0.25, ease = 'linear'] = args;
            const idx = Math.max(0, Math.min(7, Number(noteIdx) || 0));
            self._startTween(String(tag), `__noteAlpha_${idx}`, 'alpha', Number(val), Number(dur), String(ease));
          } else if (fn === 'noteTweenY') {
            const [tag, noteIdx = 0, val = 0, dur = 0.25, ease = 'linear'] = args;
            const idx = Math.max(0, Math.min(7, Number(noteIdx) || 0));
            const base = self._getLayout().receptorY;
            self._startTween(String(tag), `__noteY_${idx}`, 'y', Number(val) - base, Number(dur), String(ease));
          } else if (fn === 'runTimer') {
            const [tag, time = 1, loops = 1] = args;
            self.luaTimers.set(String(tag), {
              tag: String(tag),
              remaining: Math.max(0.01, Number(time) || 0.01),
              duration: Math.max(0.01, Number(time) || 0.01),
              loops: Math.max(0, Number(loops) || 1),
            });
          } else if (fn === 'cancelTimer') {
            self.luaTimers.delete(String(args[0]));
          } else if (fn === 'cancelTween') {
            self.tweens.delete(String(args[0]));
          } else if (fn === 'triggerEvent') {
            const [name, v1 = '', v2 = ''] = args;
            self._executePsychEvent({ name: String(name), value1: String(v1), value2: String(v2) }, true);
          } else if (fn === 'addCharacterToList') {
            const charName = args[0];
            if (charName && typeof self.song.resolveCharacter === 'function') {
              self.song.resolveCharacter(String(charName)).then((sprite) => {
                if (sprite?.atlas?.img) self._warmGpuImage(sprite.atlas.img);
              });
            }
          } else if (fn === 'playSound') {
            const [name, vol = 1] = args;
            assets.playSound(String(name), Number(vol) || 1);
          }
        },
      };

      for (const s of assets.luaScripts) {
        const rt = new window.FangLua(host);
        rt.loadScript(s.code, s.name);
        this.luaRuntimes.push(rt);
      }
      this._luaCallAll('onCreate');
      this._luaCallAll('onCreatePost');
    }

    _luaCallAll(funcName, ...args) {
      for (const rt of this.luaRuntimes) {
        rt.call(funcName, ...args);
      }
    }

    _setLuaProp(prop, val) {
      if (prop === 'defaultCamZoom') {
        if (this.song.stageData) this.song.stageData.defaultZoom = Number(val) || 1.0;
        return;
      }
      if (prop === 'camGame.zoom') { this.luaCamZoom = Number(val) || 1.0; return; }
      if (prop === 'camGame.angle') { this.luaCamAngle = Number(val) || 0; return; }
      if (prop === 'camHUD.zoom') { this.luaHudZoom = Number(val) || 1.0; return; }
      if (prop === 'camHUD.angle') { this.luaHudAngle = Number(val) || 0; return; }
      if (prop === 'camHUD.alpha') { this.luaHudAlpha = Math.max(0, Math.min(1, Number(val))); return; }
      if (prop === 'health') { this.health = Math.max(0, Math.min(1, (Number(val) || 0) / 2)); return; }
      const [obj, field] = prop.split('.');
      if (!field) return;
      if (obj === 'boyfriend' || obj === 'dad' || obj === 'gf') {
        const cp = this.charProps[obj];
        if (field === 'alpha') cp.alpha = Math.max(0, Math.min(1, Number(val)));
        else if (field === 'x') cp.x = Number(val) || 0;
        else if (field === 'y') cp.y = Number(val) || 0;
        return;
      }
      const tx = this.luaTexts.get(obj);
      if (tx) {
        if (field === 'alpha') tx.alpha = Math.max(0, Math.min(1, Number(val)));
        else if (field === 'x') tx.x = Number(val) || 0;
        else if (field === 'y') tx.y = Number(val) || 0;
        else if (field === 'visible') tx.visible = Boolean(val);
        return;
      }
      const sp = this.luaSprites.get(obj);
      if (sp) {
        if (field === 'alpha') sp.alpha = Math.max(0, Math.min(1, Number(val)));
        else if (field === 'x') sp.x = Number(val) || 0;
        else if (field === 'y') sp.y = Number(val) || 0;
        else if (field === 'visible') sp.visible = Boolean(val);
      }
    }

    _getLuaProp(prop) {
      if (prop === 'unspawnNotes.length') return this.chart?.notes?.length || 0;
      if (prop === 'defaultCamZoom') return this.song.stageData?.defaultZoom || 1.0;
      if (prop === 'camGame.zoom') return this.luaCamZoom ?? (this.song.stageData?.defaultZoom || 1.0);
      if (prop === 'camGame.angle') return this.luaCamAngle || 0;
      if (prop === 'camHUD.zoom') return this.luaHudZoom ?? 1.0;
      if (prop === 'camHUD.angle') return this.luaHudAngle || 0;
      if (prop === 'camHUD.alpha') return this.luaHudAlpha ?? 1.0;
      if (prop === 'camFollowPos.x') return this.camWorldX;
      if (prop === 'camFollowPos.y') return this.camWorldY;
      if (prop === 'health') return this.health * 2;
      if (prop.endsWith('.animation.curAnim.name')) {
        const who = prop.split('.')[0];
        if (who === 'boyfriend') return this.song.playerSprite?.anim || 'idle';
        if (who === 'dad') return this.song.oppSprite?.anim || 'idle';
        if (who === 'gf') return this.song.gfSprite?.anim || 'idle';
      }
      const [obj, field] = prop.split('.');
      if (!field) return undefined;
      if (obj === 'boyfriend' || obj === 'dad' || obj === 'gf') return this.charProps[obj]?.[field];
      return this.luaSprites.get(obj)?.[field];
    }

    _startTween(tag, target, prop, toVal, dur, ease) {
      // Cancel any existing tween on the same target+prop so instant transitions aren't overwritten
      for (const [k, existing] of this.tweens.entries()) {
        if (existing.target === target && existing.prop === prop) {
          this.tweens.delete(k);
        }
      }
      if (prop === 'zoom') {
        if (target === 'camHUD') {
          const from = this.luaHudZoom ?? 1.0;
          if (dur <= 0.011) { this.luaHudZoom = toVal; return; }
          this.tweens.set(tag, { tag, target: 'camHUD', prop, from, to: toVal, t: 0, dur: Math.max(0.01, dur), ease });
          return;
        }
        const from = this.luaCamZoom ?? (this.song.stageData?.defaultZoom || 1.0);
        if (dur <= 0.011) { this.luaCamZoom = toVal; return; }
        this.tweens.set(tag, { tag, target, prop, from, to: toVal, t: 0, dur: Math.max(0.01, dur), ease });
        return;
      }
      if (prop === 'angle') {
        const from = this.luaCamAngle || 0;
        if (dur <= 0.011) { this.luaCamAngle = toVal; return; }
        this.tweens.set(tag, { tag, target, prop, from, to: toVal, t: 0, dur: Math.max(0.01, dur), ease });
        return;
      }
      let from = this._getLuaProp(`${target}.${prop}`);
      if (from === undefined) from = 0;
      if (dur <= 0.011) {
        this._setLuaProp(`${target}.${prop}`, toVal);
        this._luaCallAll('onTweenCompleted', tag);
        return;
      }
      this.tweens.set(tag, { tag, target, prop, from: Number(from), to: Number(toVal), t: 0, dur: Math.max(0.01, dur), ease });
    }

    _updateLuaTimers(dt) {
      for (const [tag, tm] of this.luaTimers.entries()) {
        tm.remaining -= dt;
        if (tm.remaining <= 0) {
          if (tm.loops === 1) {
            this.luaTimers.delete(tag);
            this._luaCallAll('onTimerCompleted', tag, 0);
          } else {
            if (tm.loops > 1) tm.loops--;
            tm.remaining = tm.duration;
            this._luaCallAll('onTimerCompleted', tag, tm.loops);
          }
        }
      }
    }

    _updateTweens(dt) {
      for (const [tag, tw] of this.tweens.entries()) {
        tw.t += dt;
        const p = Math.min(1, tw.t / tw.dur);
        let e = p;
        const es = String(tw.ease || '').toLowerCase();
        if (es === 'quadin') e = p * p;
        else if (es === 'quadout') e = 1 - (1 - p) * (1 - p);
        else if (es === 'quadinout') e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        else if (es === 'cubein') e = p * p * p;
        else if (es === 'cubeout') e = 1 - Math.pow(1 - p, 3);
        else if (es === 'cubeinout') e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
        else if (es === 'quintin') e = Math.pow(p, 5);
        else if (es === 'quintout') e = 1 - Math.pow(1 - p, 5);
        else if (es === 'quintinout') e = p < 0.5 ? 16 * Math.pow(p, 5) : 1 - Math.pow(-2 * p + 2, 5) / 2;
        else if (es === 'sinein') e = 1 - Math.cos((p * Math.PI) / 2);
        else if (es === 'sineout') e = Math.sin((p * Math.PI) / 2);
        else if (es === 'sineinout') e = -(Math.cos(Math.PI * p) - 1) / 2;
        else if (es === 'bounceout') {
          const n1 = 7.5625, d1 = 2.75;
          let x = p;
          if (x < 1 / d1) e = n1 * x * x;
          else if (x < 2 / d1) { x -= 1.5 / d1; e = n1 * x * x + 0.75; }
          else if (x < 2.5 / d1) { x -= 2.25 / d1; e = n1 * x * x + 0.9375; }
          else { x -= 2.625 / d1; e = n1 * x * x + 0.984375; }
        } else if (es === 'elasticout') {
          e = p === 0 ? 0 : p === 1 ? 1 : Math.pow(2, -10 * p) * Math.sin((p * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
        }
        const cur = tw.from + (tw.to - tw.from) * e;
        if (tw.prop === 'zoom') {
          if (tw.target === 'camHUD') this.luaHudZoom = cur;
          else this.luaCamZoom = cur;
        }
        else if (tw.prop === 'angle' && tw.target === 'camGame') this.luaCamAngle = cur;
        else if (tw.prop === 'angle' && tw.target === 'camHUD') this.luaHudAngle = cur;
        else if (tw.prop === 'alpha' && tw.target === 'camHUD') this.luaHudAlpha = Math.max(0, Math.min(1, cur));
        else if (tw.target.startsWith('__noteAngle_')) this.noteAngleOffsets[Number(tw.target.slice(12))] = cur;
        else if (tw.target.startsWith('__noteAlpha_')) this.noteAlphaOverrides[Number(tw.target.slice(12))] = Math.max(0, Math.min(1, cur));
        else if (tw.target.startsWith('__noteY_')) this.noteYOffsets[Number(tw.target.slice(8))] = cur;
        else if (tw.target === '__bgBlack') this.bgOverlay.alpha = cur;
        else if (tw.target === '__fgBlack') this.fgOverlay.alpha = cur;
        else if (tw.target === '__bgWhite') this.bgWhite.alpha = cur;
        else if (tw.target === '__fgWhite') this.fgWhite.alpha = cur;
        else if (tw.target === '__cnCam' && this.cnCam) this.cnCam[tw.prop] = cur;
        else if (tw.target === '__fx' && this.fx) this.fx[tw.prop] = cur;
        else this._setLuaProp(`${tw.target}.${tw.prop}`, cur);

        if (p >= 1) {
          this.tweens.delete(tag);
          this._luaCallAll('onTweenCompleted', tag);
        }
      }
    }

    _executePsychEvent(ev, fromLua = false) {
      const name = String(ev.name || '').toLowerCase();
      const v1 = String(ev.value1 || '').trim();
      const v2 = String(ev.value2 || '').trim();

      // Skip redundant Camera Follow Pos spam (e.g. note camera.lua calling it twice per frame!)
      if (name === 'camera follow pos') {
        const key = `${v1}|${v2}`;
        if (fromLua && this._lastCamFollowKey === key) return;
        this._lastCamFollowKey = key;
      }

      // Skip Lua onEvent broadcast for high-frequency internal triggers that Lua scripts don't listen for
      const skipLuaBroadcast = fromLua && (name === 'camera follow pos' || name === 'play animation');
      if (!skipLuaBroadcast) {
        this._luaCallAll('onEvent', ev.name, ev.value1, ev.value2);
      }

      // Built-in BG/FG black & white toggle fallback (only when Lua didn't define Black/Black2/White/White2)
      if (name === 'black bg toggle' || name === 'black fg toggle' || name === 'white bg toggle' || name === 'white fg toggle') {
        const luaName = name === 'black bg toggle' ? 'Black' : name === 'black fg toggle' ? 'Black2' : name === 'white bg toggle' ? 'White' : 'White2';
        if (this.luaSprites.has(luaName)) return;
        const targetAlpha = Math.max(0, Math.min(1, parseFloat(v1) || 0));
        const dur = Math.max(0, parseFloat(v2) || 0);
        const key = name === 'black bg toggle' ? '__bgBlack' : name === 'black fg toggle' ? '__fgBlack' : name === 'white bg toggle' ? '__bgWhite' : '__fgWhite';
        const curObj = key === '__bgBlack' ? this.bgOverlay : key === '__fgBlack' ? this.fgOverlay : key === '__bgWhite' ? this.bgWhite : this.fgWhite;
        if (dur <= 0.011) {
          this.tweens.delete('ev_' + key);
          curObj.alpha = targetAlpha;
        } else {
          this.tweens.set('ev_' + key, { tag: 'ev_' + key, target: key, prop: 'alpha', from: curObj.alpha, to: targetAlpha, t: 0, dur, ease: 'linear' });
        }
        return;
      }

      if (name === 'codename fx' && this.fx) {
        const kind = String(v1 || '').toLowerCase();
        let opts = {};
        try { opts = JSON.parse(v2 || '{}'); } catch (_) {}
        const targetVal = Number(opts.value);
        const dur = Number(opts.durSec) || 0;
        if (!Number.isFinite(targetVal) || !(kind in this.fx)) return;
        this.tweens.delete(`fx_${kind}`);
        if (dur <= 0.02) {
          this.fx[kind] = targetVal;
        } else {
          this.tweens.set(`fx_${kind}`, {
            tag: `fx_${kind}`, target: '__fx', prop: kind,
            from: this.fx[kind], to: targetVal, t: 0, dur, ease: 'sineinout',
          });
        }
        return;
      }

      if (name === 'codename camera movement' && this.cnCam) {
        const target = parseInt(v1, 10);
        this.cnCam.target = Number.isFinite(target) ? target : 0;
        let opts = {};
        try { opts = JSON.parse(v2 || '{}'); } catch (_) {}
        const offset = Number(opts.zoomOffset) || 0;
        this.tweens.delete('cn_zoomOffset');
        if (opts.snap || !opts.ease || opts.ease === 'CLASSIC') {
          this.cnCam.zoomOffset = offset;
          this.cnCam.snapZoom = Boolean(opts.snap);
        } else {
          const bpm = this.liveBpmOverride || this.song.bpm || 120;
          const dur = Math.max(0, (Number(opts.steps) || 4) * (60 / bpm / 4));
          this.cnCam.snapZoom = false;
          this.tweens.set('cn_zoomOffset', {
            tag: 'cn_zoomOffset', target: '__cnCam', prop: 'zoomOffset',
            from: this.cnCam.zoomOffset, to: offset, t: 0, dur,
            ease: `${String(opts.ease).toLowerCase()}${String(opts.dir || '').toLowerCase()}`,
          });
        }
        return;
      }

      if (name === 'codename change stage zoom' && this.cnCam) {
        const targetZoom = parseFloat(v1);
        let opts = {};
        try { opts = JSON.parse(v2 || '{}'); } catch (_) {}
        if (!Number.isFinite(targetZoom) || targetZoom <= 0.05) return;
        const fields = [];
        if (opts.affectDefault) fields.push('defaultZoom');
        if (opts.affectBf) fields.push('bfZoom');
        if (opts.affectDad) fields.push('dadZoom');
        if (opts.affectGf) fields.push('gfZoom');
        for (const f of fields) {
          const tag = `cn_${f}`;
          this.tweens.delete(tag);
          if (opts.shouldTween && opts.durSec > 0.02) {
            this.tweens.set(tag, {
              tag, target: '__cnCam', prop: f,
              from: this.cnCam[f], to: targetZoom, t: 0, dur: opts.durSec, ease: opts.ease || 'linear',
            });
          } else {
            this.cnCam[f] = targetZoom;
          }
        }
        if (!opts.shouldTween && fields.length > 0) {
          this.luaCamZoom = targetZoom;
        }
        return;
      }

      if (name === 'set cam zoom') {
        const targetZoom = parseFloat(v1);
        const [durStr, easeRaw] = String(v2 || '').split(',');
        const dur = parseFloat(durStr) || 0;
        const ease = (easeRaw || 'linear').trim();
        if (Number.isFinite(targetZoom) && targetZoom > 0.05) {
          const from = this.luaCamZoom ?? (this.song.stageData?.defaultZoom || 1.0);
          if (dur <= 0.02) {
            this.tweens.delete('ev_camZoom');
            this.luaCamZoom = targetZoom;
          } else {
            this.tweens.set('ev_camZoom', { tag: 'ev_camZoom', target: 'camGame', prop: 'zoom', from, to: targetZoom, t: 0, dur, ease });
          }
        }
        return;
      }

      if (name === 'add camera zoom') {
        const z = parseFloat(v1);
        this.camZoomBoost = Math.min(0.18, this.camZoomBoost + (Number.isFinite(z) ? Math.abs(z) * 2.2 : 0.05));
        this.beatPulse = Math.max(this.beatPulse, 0.9);
      } else if (name === 'screen shake') {
        // format: "duration, intensity"
        const parts = v1.split(',');
        const intensity = parseFloat(parts[1]) || 0.02;
        this.screenShake = Math.max(this.screenShake, Math.min(24, intensity * 420));
      } else if (name === 'camera flash' || name === 'flash') {
        this.flashColor = v2 && v2.startsWith('#') ? v2 : '#ffffff';
        this.flashAlpha = 0.85;
      } else if (name === 'set gf speed') {
        const spd = parseInt(v1, 10);
        if (spd >= 1 && spd <= 8) this.gfSpeed = spd;
      } else if (name === 'change bpm') {
        const bpm = parseFloat(v1);
        if (bpm >= 40 && bpm <= 300) this.liveBpmOverride = bpm;
      } else if (name === 'change scroll speed') {
        const mul = parseFloat(v1);
        if (mul > 0.2 && mul <= 4.0) this.dynamicScrollSpeed = this.settings.scrollSpeed * mul;
      } else if (name === 'hey!') {
        if (this.song.playerSprite) this.song.playerSprite.play('cheer', true);
        if (this.song.gfSprite) this.song.gfSprite.play('cheer', true);
        this.playerPoseTimer = 1.0;
      } else if (name === 'play animation') {
        const anim = v1;
        const who = v2.toLowerCase();
        if (who === 'gf' || who === '2') {
          if (this.song.gfSprite) {
            this.song.gfSprite.play(anim, true);
            this.gfPoseTimer = 0.85;
          }
        } else if (who === 'dad' || who === '1' || who === 'opponent') {
          if (this.song.oppSprite) this.song.oppSprite.play(anim, true);
          this.oppPoseTimer = 1.1;
        } else {
          if (this.song.playerSprite) this.song.playerSprite.play(anim, true);
          this.playerPoseTimer = 1.1;
        }
      } else if (name === 'alt idle animation') {
        const who = v1.toLowerCase();
        const suf = v2;
        if (who === 'gf' || who === '2') {
          if (this.song.gfSprite) this.song.gfSprite.idleSuffix = suf;
        } else if (who === 'dad' || who === '1' || who === 'opponent') {
          if (this.song.oppSprite) this.song.oppSprite.idleSuffix = suf;
        } else if (who === 'bf' || who === '0' || who === 'player') {
          if (this.song.playerSprite) this.song.playerSprite.idleSuffix = suf;
        }
      } else if (name === 'camera follow pos') {
        if (!v1 && !v2) {
          this.cameraOverrideFocus = null;
          this.cameraOverrideWorld = null;
        } else {
          const cx = parseFloat(v1);
          const cy = parseFloat(v2);
          if (Number.isFinite(cx) && Number.isFinite(cy)) {
            this.cameraOverrideWorld = { x: cx, y: cy };
          }
          if (Number.isFinite(cx)) this.cameraOverrideFocus = cx < 600 ? -1 : cx > 750 ? 1 : 0;
        }
      } else if (name === 'change character' && (typeof this.song.getCachedCharacter === 'function' || typeof this.song.resolveCharacter === 'function')) {
        const slot = v1.toLowerCase();
        const charName = v2;
        if (charName) {
          const applySwap = (sprite) => {
            if (!sprite) return;
            const sd = this.song.stageData;
            const pos = sprite.atlas?.position || [0, 0];
            if (slot === 'bf' || slot === '0' || slot === 'player') {
              this.song.playerSprite = sprite;
              if (sd) {
                this.charProps.boyfriend.x = sd.boyfriend[0] + pos[0];
                this.charProps.boyfriend.y = sd.boyfriend[1] + pos[1];
              }
            } else if (slot === 'gf' || slot === '2') {
              this.song.gfSprite = sprite;
              if (sd) {
                this.charProps.gf.x = sd.girlfriend[0] + pos[0];
                this.charProps.gf.y = sd.girlfriend[1] + pos[1];
              }
            } else {
              this.song.oppSprite = sprite;
              if (sd) {
                this.charProps.dad.x = sd.opponent[0] + pos[0];
                this.charProps.dad.y = sd.opponent[1] + pos[1];
              }
            }
            if (this.cb.onCharacterChange) this.cb.onCharacterChange(this.song);
          };

          // Synchronous zero-lag swap if preloaded (normal path!)
          const cached = typeof this.song.getCachedCharacter === 'function'
            ? this.song.getCachedCharacter(charName)
            : null;
          if (cached) {
            applySwap(cached);
          } else if (typeof this.song.resolveCharacter === 'function') {
            this.song.resolveCharacter(charName).then(applySwap);
          }
        }
      }
    }

    _pushHud() {
      if (!this.cb.onHudUpdate) return;
      const activeDurationMs = (this.useCustomAudio && window.FangAudio.songDuration > 1000)
        ? window.FangAudio.songDuration
        : (this.chart ? this.chart.durationMs : 1);
      const progress = this.chart
        ? Math.max(0, Math.min(1, window.FangAudio.getSongTimeMs() / activeDurationMs))
        : 0;
      const acc = this._calcAccuracy();
      this.cb.onHudUpdate({
        score: this.score,
        combo: this.combo,
        misses: this.counts.miss,
        health: this.health,
        accuracy: acc,
        rank: this._calcRank(acc, true),
        progress,
        feverCharge: this.feverCharge,
        feverActive: this.feverActive,
      });
    }

    _spawnBurst(x, y, color, count) {
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 90 + Math.random() * 240;
        this.particles.push({
          x, y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 60,
          r: 4 + Math.random() * 5,
          color: Math.random() > 0.3 ? color : '#ffffff',
          life: 0.32 + Math.random() * 0.25,
          maxLife: 0.55,
        });
      }
    }

    _getLayout() {
      const compact = this.width < 820;
      const spacing = compact ? Math.min(62, this.width * 0.145) : Math.min(82, this.width * 0.068);
      const receptorY = this.settings.downscroll ? this.height - (compact ? 175 : 158) : (compact ? 102 : 108);
      const totalLaneW = spacing * 3;
      const oppX = compact ? -9999 : Math.max(58, this.width * 0.11);
      const playerX = compact
        ? (this.width - totalLaneW) * 0.5
        : this.width - totalLaneW - Math.max(62, this.width * 0.11);
      const arrowRadius = spacing * 0.41;
      return { compact, spacing, receptorY, oppX, playerX, arrowRadius };
    }

    _drawArrow(ctx, x, y, lane, r, fill, stroke = INK, alpha = 1, noteType = 'normal', extraAngleDeg = 0) {
      ctx.save();
      ctx.translate(x, y);
      ctx.globalAlpha = alpha;

      if (noteType === 'mine') {
        // Spiky crimson hazard mine!
        const spikes = 8;
        ctx.fillStyle = '#18050d';
        ctx.strokeStyle = '#ff2e5f';
        ctx.lineWidth = 4;
        ctx.beginPath();
        for (let i = 0; i < spikes * 2; i++) {
          const rad = i % 2 === 0 ? r * 1.08 : r * 0.6;
          const a = (i / (spikes * 2)) * Math.PI * 2 + performance.now() * 0.004;
          if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
          else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#ff2e5f';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.32, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }

      ctx.rotate(LANE_ANGLES[lane] + (extraAngleDeg * Math.PI) / 180);
      ctx.fillStyle = noteType === 'gold' ? '#ffde3b' : fill;
      ctx.strokeStyle = noteType === 'gold' ? '#ffffff' : stroke;
      ctx.lineWidth = Math.max(3, r * 0.14);
      ctx.lineJoin = 'round';

      ctx.beginPath();
      ctx.moveTo(r * 1.05, 0);
      ctx.lineTo(-r * 0.15, -r * 0.95);
      ctx.lineTo(-r * 0.15, -r * 0.42);
      ctx.lineTo(-r * 0.95, -r * 0.42);
      ctx.lineTo(-r * 0.95, r * 0.42);
      ctx.lineTo(-r * 0.15, r * 0.42);
      ctx.lineTo(-r * 0.15, r * 0.95);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      if (fill !== 'rgba(20, 14, 42, 0.72)') {
        ctx.fillStyle = 'rgba(255,255,255,0.3)';
        ctx.beginPath();
        ctx.moveTo(r * 0.68, -r * 0.08);
        ctx.lineTo(-r * 0.05, -r * 0.6);
        ctx.lineTo(-r * 0.05, -r * 0.15);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    render(timeSec) {
      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      const fftBins = window.FangAudio.getFrequencyBins(26);

      ctx.save();
      if (this.screenShake > 0.2) {
        ctx.translate(
          (Math.random() - 0.5) * this.screenShake,
          (Math.random() - 0.5) * this.screenShake
        );
      }

      const sd = this.song.stageData;
      const useWorldMode = Boolean(sd && (sd.hasStageJson || this.song.playerSprite || this.song.oppSprite || this.song.gfSprite));
      const useWebGLWorld = Boolean(useWorldMode && this.webglWorld && this.webglWorld.ready);

      // Use real GPU WebGL post-processing when available; fall back to CSS filter if not
      const useWebGL = Boolean(!useWebGLWorld && this.webglFx && this.webglFx.ready);
      if (!useWebGL && !useWebGLWorld) {
        const sat = this.fx?.saturation ?? 1;
        const con = this.fx?.contrast ?? 1;
        const desiredFilter = (Math.abs(sat - 1) > 0.02 || Math.abs(con - 1) > 0.02)
          ? `saturate(${Math.max(0, sat).toFixed(2)}) contrast(${Math.max(0.2, con).toFixed(2)})`
          : '';
        if (this._lastCanvasFilter !== desiredFilter) {
          this._lastCanvasFilter = desiredFilter;
          if (this.canvas) this.canvas.style.filter = desiredFilter;
        }
      } else if (this._lastCanvasFilter) {
        this._lastCanvasFilter = '';
        if (this.canvas) this.canvas.style.filter = '';
      }

      if (useWorldMode) {
        // Exact PsychEngine 1280x720 world camera space
        const baseScale = Math.max(w / 1280, h / 720);
        const activeZoom = this.luaCamZoom !== null ? this.luaCamZoom : (sd.defaultZoom || 0.9);
        const worldZoom = activeZoom * baseScale * (1 + this.beatPulse * 0.02 + this.camZoomBoost);

        // Build unified z-ordered render queue (Lua sprites + GF + Dad + BF)
        const hasLuaBg = Array.from(this.luaSprites.values()).some((s) => s.visible && s.img);
        const drawList = [];
        this.luaSprites.forEach((sp) => {
          if (!sp.visible || !sp.img || sp.alpha <= 0.01 || sp.camera === 'hud') return;
          drawList.push({ order: sp.order, type: 'lua', sp });
        });
        if (this.song.gfSprite && this.charProps.gf.alpha > 0.01) {
          drawList.push({ order: this.charProps.gf.order, type: 'gf' });
        }
        if (this.song.oppSprite && this.charProps.dad.alpha > 0.01) {
          drawList.push({ order: this.charProps.dad.order, type: 'dad' });
        }
        if (this.song.playerSprite && this.charProps.boyfriend.alpha > 0.01) {
          drawList.push({ order: this.charProps.boyfriend.order, type: 'bf' });
        }
        drawList.sort((a, b) => a.order - b.order);

        if (useWebGLWorld) {
          // Clear 2D overlay canvas so the GPU WebGL world canvas shows cleanly underneath
          ctx.clearRect(0, 0, w, h);
          const glW = this.webglWorld;
          const fx = this.fx || {};
          const needsPostFX = (
            (glW.customShaders && glW.customShaders.length > 0) ||
            Math.abs((fx.saturation ?? 1) - 1) > 0.015 ||
            Math.abs((fx.contrast ?? 1) - 1) > 0.015 ||
            (fx.bloom || 0) > 0.05 ||
            Math.abs(fx.warp || 0) > 0.01 ||
            (fx.radial || 0) > 0.002 ||
            Math.abs(fx.heatwave || 0) > 0.002
          );
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          glW.beginFrame(w, h, dpr, needsPostFX);

          const WGL = window.FangWebGL;
          let camMat = [1, 0, 0, 1, 0, 0];
          camMat = WGL.matTranslate(camMat, w * 0.5, h * 0.5);
          if (Math.abs(this.luaCamAngle) > 0.01) {
            camMat = WGL.matRotate(camMat, (this.luaCamAngle * Math.PI) / 180);
          }
          camMat = WGL.matScale(camMat, worldZoom, worldZoom);
          camMat = WGL.matTranslate(camMat, -this.camWorldX, -this.camWorldY);

          if (this.song.stageImage && !hasLuaBg) {
            const img = this.song.stageImage;
            glW.drawSubImageMatrix(
              img, 0, 0, img.width, img.height,
              -600, -250, Math.max(2400, img.width), Math.max(1200, img.height),
              camMat, 1, null, 'source-over', false, Boolean(sd.isPixelStage)
            );
          }

          for (const item of drawList) {
            if (item.type === 'lua') {
              const sp = item.sp;
              let m = camMat;
              const zf = sp.zoomFactor ?? 1.0;
              if (Math.abs(zf - 1.0) > 0.001 && activeZoom > 0.05) {
                const effZoom = Math.max(0.05, 1 + (activeZoom - 1) * zf);
                const zRatio = effZoom / activeZoom;
                m = WGL.matTranslate(m, this.camWorldX, this.camWorldY);
                m = WGL.matScale(m, zRatio, zRatio);
                m = WGL.matTranslate(m, -this.camWorldX, -this.camWorldY);
              }
              const px = sp.x + (this.camWorldX - 640) * (1 - (sp.scrollX ?? 1));
              const py = sp.y + (this.camWorldY - 360) * (1 - (sp.scrollY ?? 1));
              if (sp.animated && sp.anims && sp.curAnim && sp.anims[sp.curAnim]) {
                const a = sp.anims[sp.curAnim];
                const f = a.frames[Math.min(a.frames.length - 1, sp.frameIdx)];
                const dw = f.w * sp.scaleX;
                const dh = f.h * sp.scaleY;
                const fxOff = -f.frameX * sp.scaleX;
                const fyOff = -f.frameY * sp.scaleY;
                if (f.rotated) {
                  let rm = WGL.matTranslate(m, px + fxOff + dh * 0.5, py + fyOff + dw * 0.5);
                  rm = WGL.matRotate(rm, -Math.PI / 2);
                  glW.drawSubImageMatrix(sp.img, f.x, f.y, f.w, f.h, -dw * 0.5, -dh * 0.5, dw, dh, rm, sp.alpha, sp.color, sp.blendMode, false);
                } else {
                  glW.drawSubImageMatrix(sp.img, f.x, f.y, f.w, f.h, px + fxOff, py + fyOff, dw, dh, m, sp.alpha, sp.color, sp.blendMode, false);
                }
              } else if (!sp.animated) {
                const dw = sp.img.width * sp.scaleX;
                const dh = sp.img.height * sp.scaleY;
                const dx = sp.centerOrigin ? px + (sp.img.width - dw) * 0.5 : px;
                const dy = sp.centerOrigin ? py + (sp.img.height - dh) * 0.5 : py;
                if (sp.skewX && Math.abs(sp.skewX) > 0.05) {
                  const ox = sp.originX ?? (dw * 0.5);
                  const oy = sp.originY ?? (dh * 0.5);
                  let sm = WGL.matTranslate(m, dx + ox, dy + oy);
                  sm = WGL.matSkewX(sm, sp.skewX);
                  glW.drawSubImageMatrix(sp.img, 0, 0, sp.img.width, sp.img.height, -ox, -oy, dw, dh, sm, sp.alpha, sp.color, sp.blendMode, false);
                } else {
                  glW.drawSubImageMatrix(sp.img, 0, 0, sp.img.width, sp.img.height, dx, dy, dw, dh, m, sp.alpha, sp.color, sp.blendMode, false);
                }
              }
            } else {
              const isBf = item.type === 'bf';
              const isGf = item.type === 'gf';
              const sprite = isBf ? this.song.playerSprite : isGf ? this.song.gfSprite : this.song.oppSprite;
              const cp = isBf ? this.charProps.boyfriend : isGf ? this.charProps.gf : this.charProps.dad;
              const spec = sprite?.getWorldDrawSpec?.(cp.x, cp.y, isBf);
              if (!spec) continue;
              let cm = camMat;
              if (spec.doFlip) {
                cm = WGL.matTranslate(cm, spec.cx, 0);
                cm = WGL.matScale(cm, -1, 1);
                cm = WGL.matTranslate(cm, -spec.cx, 0);
              }
              if (spec.f.rotated) {
                let rm = WGL.matTranslate(cm, spec.dx + spec.dh * 0.5, spec.dy + spec.dw * 0.5);
                rm = WGL.matRotate(rm, -Math.PI / 2);
                glW.drawSubImageMatrix(spec.img, spec.f.x, spec.f.y, spec.f.w, spec.f.h, -spec.dw * 0.5, -spec.dh * 0.5, spec.dw, spec.dh, rm, cp.alpha, cp.color, 'source-over', false, spec.nearest);
              } else {
                glW.drawSubImageMatrix(spec.img, spec.f.x, spec.f.y, spec.f.w, spec.f.h, spec.dx, spec.dy, spec.dw, spec.dh, cm, cp.alpha, cp.color, 'source-over', false, spec.nearest);
              }
            }
          }
          if (needsPostFX) glW.endFrame(fx, timeSec);
        } else {
          if (this.webglWorld) this.webglWorld.hide();
          ctx.save();
          ctx.translate(w * 0.5, h * 0.5);
          if (Math.abs(this.luaCamAngle) > 0.01) {
            ctx.rotate((this.luaCamAngle * Math.PI) / 180);
          }
          ctx.scale(worldZoom, worldZoom);
          ctx.translate(-this.camWorldX, -this.camWorldY);

          if (this.song.stageImage && !hasLuaBg) {
            const img = this.song.stageImage;
            if (sd.isPixelStage) ctx.imageSmoothingEnabled = false;
            ctx.drawImage(img, -600, -250, Math.max(2400, img.width), Math.max(1200, img.height));
          }

          for (const item of drawList) {
            if (item.type === 'lua') {
              const sp = item.sp;
              ctx.save();
              ctx.globalAlpha = sp.alpha;
              ctx.globalCompositeOperation = sp.blendMode || 'source-over';
              const zf = sp.zoomFactor ?? 1.0;
              if (Math.abs(zf - 1.0) > 0.001 && activeZoom > 0.05) {
                const effZoom = Math.max(0.05, 1 + (activeZoom - 1) * zf);
                const zRatio = effZoom / activeZoom;
                ctx.translate(this.camWorldX, this.camWorldY);
                ctx.scale(zRatio, zRatio);
                ctx.translate(-this.camWorldX, -this.camWorldY);
              }
              const px = sp.x + (this.camWorldX - 640) * (1 - (sp.scrollX ?? 1));
              const py = sp.y + (this.camWorldY - 360) * (1 - (sp.scrollY ?? 1));
              if (sp.animated && sp.anims && sp.curAnim && sp.anims[sp.curAnim]) {
                const a = sp.anims[sp.curAnim];
                const f = a.frames[Math.min(a.frames.length - 1, sp.frameIdx)];
                const dw = f.w * sp.scaleX;
                const dh = f.h * sp.scaleY;
                const fx = -f.frameX * sp.scaleX;
                const fy = -f.frameY * sp.scaleY;
                if (f.rotated) {
                  ctx.translate(px + fx + dh * 0.5, py + fy + dw * 0.5);
                  ctx.rotate(-Math.PI / 2);
                  this._drawTintedImage(ctx, sp.img, f.x, f.y, f.w, f.h, -dw * 0.5, -dh * 0.5, dw, dh, sp.color);
                } else {
                  this._drawTintedImage(ctx, sp.img, f.x, f.y, f.w, f.h, px + fx, py + fy, dw, dh, sp.color);
                }
              } else if (!sp.animated) {
                const dw = sp.img.width * sp.scaleX;
                const dh = sp.img.height * sp.scaleY;
                const dx = sp.centerOrigin ? px + (sp.img.width - dw) * 0.5 : px;
                const dy = sp.centerOrigin ? py + (sp.img.height - dh) * 0.5 : py;
                if (sp.skewX && Math.abs(sp.skewX) > 0.05) {
                  const ox = sp.originX ?? (dw * 0.5);
                  const oy = sp.originY ?? (dh * 0.5);
                  ctx.translate(dx + ox, dy + oy);
                  ctx.transform(1, 0, Math.max(-0.5, Math.min(0.5, Math.tan((sp.skewX * Math.PI) / 180))), 1, 0, 0);
                  this._drawTintedImage(ctx, sp.img, 0, 0, sp.img.width, sp.img.height, -ox, -oy, dw, dh, sp.color);
                } else {
                  this._drawTintedImage(ctx, sp.img, 0, 0, sp.img.width, sp.img.height, dx, dy, dw, dh, sp.color);
                }
              }
              ctx.restore();
            } else if (item.type === 'gf') {
              ctx.save();
              ctx.globalAlpha = this.charProps.gf.alpha;
              this.song.gfSprite.drawWorld(ctx, this.charProps.gf.x, this.charProps.gf.y, false, this.charProps.gf.color, this._drawTintedImage.bind(this));
              ctx.restore();
            } else if (item.type === 'dad') {
              ctx.save();
              ctx.globalAlpha = this.charProps.dad.alpha;
              this.song.oppSprite.drawWorld(ctx, this.charProps.dad.x, this.charProps.dad.y, false, this.charProps.dad.color, this._drawTintedImage.bind(this));
              ctx.restore();
            } else if (item.type === 'bf') {
              ctx.save();
              ctx.globalAlpha = this.charProps.boyfriend.alpha;
              this.song.playerSprite.drawWorld(ctx, this.charProps.boyfriend.x, this.charProps.boyfriend.y, true, this.charProps.boyfriend.color, this._drawTintedImage.bind(this));
              ctx.restore();
            }
          }
          ctx.restore();
        }
      } else {
        if (this.webglWorld) this.webglWorld.hide();
        const zoom = 1 + this.beatPulse * (this.feverActive ? 0.032 : 0.018) + this.camZoomBoost;
        ctx.save();
        ctx.translate(w * 0.5 - this.cameraFocus * 22, h * 0.5);
        ctx.scale(zoom, zoom);
        ctx.translate(-w * 0.5, -h * 0.5);

        if (this.song.stageImage) {
          const img = this.song.stageImage;
          const imgRatio = img.width / Math.max(1, img.height);
          const vpRatio = w / Math.max(1, h);
          let dw = w, dh = h, dx = 0, dy = 0;
          if (imgRatio > vpRatio) { dw = h * imgRatio; dx = (w - dw) * 0.5; }
          else { dh = w / imgRatio; dy = (h - dh) * 0.5; }
          ctx.drawImage(img, dx, dy, dw, dh);
          ctx.fillStyle = this.feverActive ? 'rgba(255,222,59,0.12)' : 'rgba(8,5,22,0.22)';
          ctx.fillRect(0, 0, w, h);
        } else {
          window.FangStage.drawStageBackground(
            ctx, w, h, this.song.stageTheme || 'rooftop',
            this.beatPulse, this.feverActive, timeSec, fftBins
          );
        }

        const charScale = Math.min(1.08, Math.max(0.62, Math.min(w / 1180, h / 720)));
        const floorY = h * 0.785;

        if (!this.song.stageImage) {
          window.FangStage.drawBoombox(ctx, w * 0.5, floorY - 8, charScale * 0.9, this.beatPulse);
        }
        if (this.song.gfSprite) {
          this.song.gfSprite.draw(ctx, w * 0.5, floorY - (this.song.stageImage ? 12 : 128 * charScale * 0.85), charScale * 0.94, this.beatPulse);
        }

        const oppXPos = w * (w < 820 ? 0.24 : 0.30);
        const plyXPos = w * (w < 820 ? 0.76 : 0.70);

        if (this.song.oppSprite) this.song.oppSprite.draw(ctx, oppXPos, floorY + 12, charScale, this.beatPulse);
        else window.FangStage.drawOpponent(ctx, oppXPos, floorY, charScale, this.song.opponentId || 'kairo', this.beatPulse, this.oppPose, this.oppPoseTimer, this.oppPoseTimer > 0.2);

        if (this.song.playerSprite) this.song.playerSprite.draw(ctx, plyXPos, floorY + 12, charScale, this.beatPulse);
        else window.FangStage.drawPlayer(ctx, plyXPos, floorY, charScale, this.beatPulse, this.playerPose, this.playerPoseTimer, this.playerPoseTimer > 0.2, this.feverActive);

        ctx.restore();
      }

      if (this.mode === 'playing' || this.mode === 'countdown' || this.mode === 'paused') {
        ctx.save();
        ctx.globalAlpha = this.luaHudAlpha ?? 1.0;
        const hz = this.luaHudZoom || 1.0;
        const ha = this.luaHudAngle || 0;
        if (Math.abs(hz - 1.0) > 0.005 || Math.abs(ha) > 0.01) {
          ctx.translate(w * 0.5, h * 0.5);
          if (Math.abs(ha) > 0.01) ctx.rotate((ha * Math.PI) / 180);
          if (Math.abs(hz - 1.0) > 0.005) ctx.scale(hz, hz);
          ctx.translate(-w * 0.5, -h * 0.5);
        }
        this._renderHighway(ctx);
        // Render HUD-camera Lua sprites (setObjectCamera(tag, 'hud'))
        if (this.luaSprites && this.luaSprites.size > 0) {
          const sx = w / 1280;
          const sy = h / 720;
          const hudSprites = Array.from(this.luaSprites.values())
            .filter((sp) => sp.visible && sp.img && sp.alpha > 0.01 && sp.camera === 'hud')
            .sort((a, b) => a.order - b.order);
          for (const sp of hudSprites) {
            ctx.save();
            ctx.globalAlpha = sp.alpha * (this.luaHudAlpha ?? 1.0);
            ctx.globalCompositeOperation = sp.blendMode || 'source-over';
            if (sp.animated && sp.anims && sp.curAnim && sp.anims[sp.curAnim]) {
              const a = sp.anims[sp.curAnim];
              const f = a.frames[Math.min(a.frames.length - 1, sp.frameIdx)];
              this._drawTintedImage(ctx, sp.img, f.x, f.y, f.w, f.h, sp.x * sx, sp.y * sy, f.w * sp.scaleX * sx, f.h * sp.scaleY * sy, sp.color);
            } else if (!sp.animated) {
              const dw = sp.img.width * sp.scaleX;
              const dh = sp.img.height * sp.scaleY;
              const dx = sp.centerOrigin ? sp.x + (sp.img.width - dw) * 0.5 : sp.x;
              const dy = sp.centerOrigin ? sp.y + (sp.img.height - dh) * 0.5 : sp.y;
              this._drawTintedImage(ctx, sp.img, 0, 0, sp.img.width, sp.img.height, dx * sx, dy * sy, dw * sx, dh * sy, sp.color);
            }
            ctx.restore();
          }
        }
        // Render visible Lua HUD texts (makeLuaText)
        if (this.luaTexts && this.luaTexts.size > 0) {
          const sx = w / 1280;
          const sy = h / 720;
          this.luaTexts.forEach((tx) => {
            if (!tx.visible || tx.alpha <= 0.01 || !tx.text) return;
            ctx.save();
            ctx.globalAlpha = tx.alpha * (this.luaHudAlpha ?? 1.0);
            ctx.font = `700 ${Math.round(tx.size * sy)}px "Chakra Petch", sans-serif`;
            ctx.lineWidth = 4;
            ctx.strokeStyle = INK;
            ctx.fillStyle = tx.color || '#fff';
            ctx.strokeText(tx.text, tx.x * sx, tx.y * sy);
            ctx.fillText(tx.text, tx.x * sx, tx.y * sy);
            ctx.restore();
          });
        }
        ctx.restore();
      }

      // On-canvas bouncy combo counter
      if (this.mode === 'playing' && this.combo >= 5) {
        const l = this._getLayout();
        ctx.save();
        ctx.translate(w * 0.5, h * 0.28);
        const s = 1 + this.comboBounce * 0.22;
        ctx.scale(s, s);
        ctx.textAlign = 'center';
        ctx.font = '900 44px Bungee, sans-serif';
        ctx.lineWidth = 8;
        ctx.strokeStyle = INK;
        ctx.strokeText(`${this.combo}`, 0, 0);
        ctx.fillStyle = this.feverActive ? '#ffde3b' : '#ffffff';
        ctx.fillText(`${this.combo}`, 0, 0);
        ctx.font = '700 13px "Chakra Petch", sans-serif';
        ctx.fillStyle = this.feverActive ? '#ff4fd8' : '#00e5ff';
        ctx.fillText('COMBO', 0, 20);
        ctx.restore();
      }

      // Early / Late timing tag
      if (this.mode === 'playing' && this.settings.showTiming && this.lastTimingAlpha > 0.05) {
        const l = this._getLayout();
        ctx.save();
        ctx.globalAlpha = this.lastTimingAlpha;
        ctx.font = '700 15px "Chakra Petch", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = this.lastTimingColor;
        ctx.strokeStyle = INK;
        ctx.lineWidth = 4;
        const ty = l.receptorY + (this.settings.downscroll ? -56 : 62);
        ctx.strokeText(this.lastTimingTag, l.playerX + l.spacing * 1.5, ty);
        ctx.fillText(this.lastTimingTag, l.playerX + l.spacing * 1.5, ty);
        ctx.restore();
      }

      this.particles.forEach((pt) => {
        ctx.save();
        ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });

      this.popups.forEach((p) => {
        ctx.save();
        ctx.globalAlpha = Math.min(1, (p.life / p.maxLife) * 1.4);
        ctx.font = `900 ${Math.round(32 * p.scale)}px Bungee, sans-serif`;
        ctx.textAlign = 'center';
        ctx.lineWidth = 7;
        ctx.strokeStyle = INK;
        ctx.strokeText(p.text, p.x, p.y);
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, p.x, p.y);
        ctx.restore();
      });

      if (this.mode === 'countdown') {
        const label = this.countdownValue > 0 ? String(this.countdownValue) : 'GO!!';
        const col = this.countdownValue === 0 ? '#76ff33' : '#ffde3b';
        ctx.save();
        ctx.font = '900 110px Bungee, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const pop = 1 + (0.6 - this.countdownTimer) * 0.25;
        ctx.translate(w * 0.5, h * 0.44);
        ctx.scale(pop, pop);
        ctx.lineWidth = 12;
        ctx.strokeStyle = INK;
        ctx.strokeText(label, 0, 0);
        ctx.fillStyle = col;
        ctx.fillText(label, 0, 0);
        ctx.restore();
      }

      // Soft bloom glow overlay (2D fallback only when neither WebGL path is active)
      if (!useWebGL && !useWebGLWorld && this.fx && this.fx.bloom > 0.25) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = Math.min(0.32, this.fx.bloom * 0.04);
        ctx.fillStyle = '#fff5f8';
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }

      // Cinematic letterbox bars (Codename Cinematic Bars event)
      if (this.fx && this.fx.bars > 0.005) {
        const barH = Math.round(h * 0.16 * Math.min(1, this.fx.bars));
        ctx.save();
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, w, barH);
        ctx.fillRect(0, h - barH, w, barH);
        ctx.restore();
      }

      // BG/FG Black & White toggle overlays (from PsychEngine custom_events)
      if (this.bgOverlay.alpha > 0.01) {
        ctx.save(); ctx.globalAlpha = this.bgOverlay.alpha; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h); ctx.restore();
      }
      if (this.bgWhite.alpha > 0.01) {
        ctx.save(); ctx.globalAlpha = this.bgWhite.alpha; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.restore();
      }
      if (this.fgOverlay.alpha > 0.01) {
        ctx.save(); ctx.globalAlpha = this.fgOverlay.alpha; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h); ctx.restore();
      }
      if (this.fgWhite.alpha > 0.01) {
        ctx.save(); ctx.globalAlpha = this.fgWhite.alpha; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.restore();
      }

      if (this.flashAlpha > 0.02) {
        ctx.save();
        ctx.globalAlpha = this.flashAlpha;
        ctx.fillStyle = this.flashColor;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }

      ctx.restore();

      // Run real GPU WebGL GLSL shader pass (bloom, warp, radial blur, heatwave, saturation, contrast)
      if (useWebGL) {
        this.webglFx.render(this.fx, timeSec);
      }
    }

    _warmGpuImage(img) {
      if (!img) return;
      if (this.webglWorld && this.webglWorld.ready) {
        this.webglWorld.warmImage(img);
      }
      if (!this.tintCtx) return;
      try {
        if (this.tintCanvas.width < 16) this.tintCanvas.width = 16;
        if (this.tintCanvas.height < 16) this.tintCanvas.height = 16;
        const w = img.width || 1;
        const h = img.height || 1;
        // Draw the FULL source texture scaled into 16x16 so Chromium uploads every tile to the GPU upfront
        this.tintCtx.drawImage(img, 0, 0, w, h, 0, 0, 16, 16);
      } catch (_) {}
    }

    _warmUpModTextures() {
      const seen = new Set();
      const warm = (img) => {
        if (!img || seen.has(img)) return;
        seen.add(img);
        this._warmGpuImage(img);
      };
      if (Array.isArray(this.song.preloadedSprites)) {
        for (const sp of this.song.preloadedSprites) warm(sp?.atlas?.img);
      }
      warm(this.song.playerSprite?.atlas?.img);
      warm(this.song.oppSprite?.atlas?.img);
      warm(this.song.gfSprite?.atlas?.img);
      warm(this.song.stageImage);
      warm(this.song.defaultArrowAtlas?.img);
    }

    _drawTintedImage(ctx, img, sx, sy, sw, sh, dx, dy, dw, dh, hexColor) {
      if (!hexColor || hexColor.toUpperCase() === '#FFFFFF') {
        ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
        return;
      }
      const tw = Math.max(1, Math.round(dw));
      const th = Math.max(1, Math.round(dh));
      // Only grow tintCanvas to avoid reallocating GPU backing memory every frame
      if (this.tintCanvas.width < tw) this.tintCanvas.width = tw;
      if (this.tintCanvas.height < th) this.tintCanvas.height = th;
      const tc = this.tintCtx;
      tc.globalCompositeOperation = 'source-over';
      tc.clearRect(0, 0, tw, th);
      tc.drawImage(img, sx, sy, sw, sh, 0, 0, tw, th);
      tc.globalCompositeOperation = 'multiply';
      tc.fillStyle = hexColor;
      tc.fillRect(0, 0, tw, th);
      tc.globalCompositeOperation = 'destination-in';
      tc.drawImage(img, sx, sy, sw, sh, 0, 0, tw, th);
      ctx.drawImage(this.tintCanvas, 0, 0, tw, th, dx, dy, dw, dh);
    }

    _renderHighway(ctx) {
      const l = this._getLayout();
      const colors = this._getLaneColors();
      const speedPxPerMs = 0.36 * (this.dynamicScrollSpeed || this.settings.scrollSpeed);
      const dir = this.settings.downscroll ? -1 : 1;
      const songTime = this.mode === 'countdown' ? -1500 : this._getEffectiveTimeMs();

      ctx.save();
      ctx.fillStyle = 'rgba(8, 5, 22, 0.38)';
      ctx.beginPath();
      ctx.roundRect(l.playerX - l.spacing * 0.62, 0, l.spacing * 4.24, this.height, 0);
      ctx.fill();
      if (!l.compact) {
        ctx.beginPath();
        ctx.roundRect(l.oppX - l.spacing * 0.62, 0, l.spacing * 4.24, this.height, 0);
        ctx.fill();
      }
      ctx.restore();

      const defaultAtlas = this.song.defaultArrowAtlas || null;
      const drawNoteFn = window.FangFnf?.drawNoteAtlasFrame;
      const targetArrowSize = l.arrowRadius * 2.18;

      for (let i = 0; i < 4; i++) {
        if (!l.compact) {
          const flash = this.oppReceptorFlash[i];
          const drawnOpp = defaultAtlas && drawNoteFn && drawNoteFn(
            ctx, defaultAtlas, i, flash > 0.25 ? 'confirm' : 'static',
            l.oppX + i * l.spacing, l.receptorY + this.noteYOffsets[i],
            targetArrowSize * (1 + flash * 0.12),
            0.9 * this.noteAlphaOverrides[i], this.noteAngleOffsets[i]
          );
          if (!drawnOpp) {
            this._drawArrow(
              ctx, l.oppX + i * l.spacing, l.receptorY + this.noteYOffsets[i], i,
              l.arrowRadius * (1 + flash * 0.14),
              flash > 0.2 ? colors[i] : 'rgba(20, 14, 42, 0.72)',
              flash > 0.2 ? '#fff' : INK, 0.9 * this.noteAlphaOverrides[i],
              'normal', this.noteAngleOffsets[i]
            );
          }
        }

        const pFlash = Math.max(this.receptorFlash[i], this.laneHeld[i] ? 0.55 : 0);
        const recKind = this.receptorFlash[i] > 0.35 ? 'confirm' : this.laneHeld[i] ? 'press' : 'static';
        const drawnPly = defaultAtlas && drawNoteFn && drawNoteFn(
          ctx, defaultAtlas, i, recKind,
          l.playerX + i * l.spacing, l.receptorY + this.noteYOffsets[i + 4],
          targetArrowSize * (this.laneHeld[i] ? 0.94 : 1 + pFlash * 0.08),
          this.noteAlphaOverrides[i + 4], this.noteAngleOffsets[i + 4]
        );
        if (!drawnPly) {
          this._drawArrow(
            ctx, l.playerX + i * l.spacing, l.receptorY + this.noteYOffsets[i + 4], i,
            l.arrowRadius * (this.laneHeld[i] ? 0.92 : 1 + pFlash * 0.1),
            pFlash > 0.2 ? colors[i] : 'rgba(20, 14, 42, 0.72)',
            pFlash > 0.2 ? '#fff' : '#d6d0f5', this.noteAlphaOverrides[i + 4],
            'normal', this.noteAngleOffsets[i + 4]
          );
        }
      }

      if (!this.chart) return;

      for (const n of this.chart.notes) {
        if (n.side === 'opp' && l.compact) continue;
        if (n.hit && (!n.sustain || songTime > n.time + n.sustain)) continue;
        if (n.missed && songTime > n.time + 450) continue;

        const baseX = n.side === 'player' ? l.playerX : l.oppX;
        const dt = n.time - songTime;
        const mc = this.modchart ? this.modchart[n.side === 'player' ? 1 : 0] : null;
        let modX = 0;
        let modY = 0;
        if (mc) {
          const songSec = songTime * 0.001;
          if (Math.abs(mc.drunk) > 0.01) modX += Math.sin(songSec * 2.2 + n.lane * 0.8 + dt * 0.0025) * 18 * mc.drunk;
          if (Math.abs(mc.wave) > 0.01) modY += Math.sin(songSec * 3.0 + n.lane * 0.9) * 14 * mc.wave;
          const distNorm = Math.max(0, Math.min(1.5, Math.abs(dt) / 900));
          if (Math.abs(mc.boost) > 0.01) modY += Math.sin(distNorm * Math.PI * 0.5) * 14 * mc.boost * dir;
          if (Math.abs(mc.brake) > 0.01) modY -= Math.sin(distNorm * Math.PI * 0.5) * 10 * mc.brake * dir;
        }
        const x = baseX + n.lane * l.spacing + modX;
        const y = l.receptorY + dt * speedPxPerMs * dir + modY;

        const tailEndY = l.receptorY + (dt + (n.sustain || 0)) * speedPxPerMs * dir;
        if (y > this.height + 140 && tailEndY > this.height + 140) continue;
        if (y < -140 && tailEndY < -140) continue;

        const noteAtlas = (n.texture && this.noteAtlases.get(n.texture)) || defaultAtlas;

        if (n.sustain > 60 && n.noteType !== 'mine') {
          const startY = n.hit ? l.receptorY : y;
          const tailW = l.arrowRadius * 0.56;
          const alpha = (n.missed ? 0.28 : 0.78) * this.noteAlphaOverrides[n.side === 'player' ? n.lane + 4 : n.lane];
          ctx.save();
          ctx.globalAlpha = alpha;
          const holdFrame = noteAtlas?.lanes?.[n.lane]?.hold?.[0];
          const endFrame = noteAtlas?.lanes?.[n.lane]?.holdEnd?.[0];
          if (holdFrame && noteAtlas?.img) {
            const topY = Math.min(startY, tailEndY);
            const barH = Math.abs(tailEndY - startY);
            const drawW = l.arrowRadius * 0.68;
            ctx.drawImage(noteAtlas.img, holdFrame.x, holdFrame.y, holdFrame.w, holdFrame.h, x - drawW * 0.5, topY, drawW, Math.max(1, barH));
            if (endFrame) {
              const eh = drawW * (endFrame.h / Math.max(1, endFrame.w));
              ctx.save();
              ctx.translate(x, tailEndY);
              if (dir === -1) ctx.scale(1, -1);
              ctx.drawImage(noteAtlas.img, endFrame.x, endFrame.y, endFrame.w, endFrame.h, -drawW * 0.5, 0, drawW, eh);
              ctx.restore();
            }
          } else {
            ctx.fillStyle = n.noteType === 'gold' ? '#ffde3b' : colors[n.lane];
            ctx.strokeStyle = INK;
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.roundRect(x - tailW * 0.5, Math.min(startY, tailEndY), tailW, Math.abs(tailEndY - startY), tailW * 0.4);
            ctx.fill();
            ctx.stroke();
          }
          ctx.restore();
        }

        if (!n.hit) {
          const slotIdx = n.side === 'player' ? n.lane + 4 : n.lane;
          const alpha = (n.missed ? 0.3 : 1) * this.noteAlphaOverrides[slotIdx];
          const drawnNote = (n.noteType || 'normal') === 'normal' && noteAtlas && drawNoteFn && drawNoteFn(
            ctx, noteAtlas, n.lane, 'note',
            x, y, targetArrowSize, alpha, this.noteAngleOffsets[slotIdx]
          );
          if (!drawnNote) {
            this._drawArrow(
              ctx, x, y, n.lane, l.arrowRadius * 0.98,
              colors[n.lane], INK, alpha,
              n.noteType || 'normal',
              this.noteAngleOffsets[slotIdx]
            );
          }
        }
      }
    }
  }

  window.FangGame = RhythmGame;
})();
