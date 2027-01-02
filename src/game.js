/* ==========================================================================
   FANG & FUNK — Core Rhythm Gameplay Loop v2.0
   Note skins, Hazard Mines, Golden Fever Notes, Modifiers, EARLY/LATE ms,
   On-canvas Combo Counter, Real-Time FFT Visualizer & Practice Mode.
   ========================================================================== */

(function () {
  function cameraEase(name, progress) {
    const p = Math.max(0, Math.min(1, progress));
    const key = String(name || '').toLowerCase();
    const dir = key.endsWith('inout') ? 'inout' : key.endsWith('out') ? 'out' : 'in';
    const base = key.replace(/inout$|out$|in$/, '');
    let easeIn;
    if (base === 'sine') easeIn = t => 1 - Math.cos(t * Math.PI / 2);
    else if (base === 'circ') easeIn = t => 1 - Math.sqrt(Math.max(0, 1 - t * t));
    else if (base === 'expo') easeIn = t => t === 0 ? 0 : Math.pow(2, 10 * t - 10);
    else if (base === 'quad') easeIn = t => t * t;
    else if (base === 'cube' || base === 'cubic') easeIn = t => t * t * t;
    else if (base === 'quart') easeIn = t => Math.pow(t, 4);
    else if (base === 'quint') easeIn = t => Math.pow(t, 5);
    else if (base === 'back') easeIn = t => 2.70158 * t * t * t - 1.70158 * t * t;
    else return p;
    return dir === 'out' ? 1 - easeIn(1 - p)
      : dir === 'inout' ? (p < 0.5 ? easeIn(p * 2) / 2 : 1 - easeIn((1 - p) * 2) / 2)
      : easeIn(p);
  }

  function lowerNoteBound(notes, time) {
    let lo = 0, hi = notes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (notes[mid].time < time) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  function applyLuaGraphicSize(sp, width, height, replay = false) {
    if (!replay) sp.pendingScaleAxes = {};
    const w = Math.max(0, Number(width) || 0);
    const h = Math.max(0, Number(height) || 0);
    sp.pendingGraphicSize = [w, h];
    if (!sp.img || !sp.img.width || !sp.img.height) return;
    if (sp.animated && !sp.atlasFrames) return;
    const frame = sp.anims?.[sp.curAnim]?.frames?.[0] || sp.atlasFrames?.[0];
    const baseW = frame?.frameW || frame?.w || sp.img.width;
    const baseH = frame?.frameH || frame?.h || sp.img.height;
    if (w && h) { sp.scaleX = w / baseW; sp.scaleY = h / baseH; }
    else if (w || h) {
      const scale = w ? w / baseW : h / baseH;
      sp.scaleX = scale;
      sp.scaleY = scale;
    }
    Object.assign(sp, sp.pendingScaleAxes || {});
    sp.pendingScaleAxes = {};
    sp.pendingGraphicSize = null;
  }

  function registerLuaAnimation(sp, spec) {
    if (!sp.atlasFrames) { sp.pendingAnims.push(spec); return; }
    const prefix = String(spec.prefix || '').toLowerCase();
    let frames = sp.atlasFrames.filter(f => f.name.toLowerCase().startsWith(prefix))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (spec.indices) frames = spec.indices.map(i => frames[Number(i)]).filter(Boolean);
    if (!frames.length) return;
    sp.anims[spec.animName] = { frames, fps: Number(spec.fps) || 24, loop: Boolean(spec.loop) };
    if (!sp.curAnim) sp.curAnim = spec.animName;
  }

  function luaColor(value) {
    if (typeof value === 'number') return (value >>> 0) & 0xffffff;
    const hex = String(value || '').replace(/^#|^0x/i, '');
    return /^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex) ? parseInt(hex.slice(-6), 16) : 0xffffff;
  }
  function colorString(value) { return '#' + luaColor(value).toString(16).padStart(6, '0'); }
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
      this.camZoomModulo = 2;
      this.camZoomStrength = 0.85;
      this.lastBeatIndex = -1;
      this.lastDanceBeatIndex = -1;
      this._songEnding = false;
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
      this.hudZoomBoost = 0;
      this.flashAlpha = 0;
      this.flashDuration = 1 / 1.8;
      this.flashColor = '#ffffff';
      this.cameraOverrideFocus = null;
      this.cameraOverrideWorld = null; // { x, y } from Camera Follow Pos
      this.camWorldX = 640;
      this.camWorldY = 360;
      this.dynamicScrollSpeed = null;
      this.liveBpmOverride = null;
      this.tempoOverrideAnchor = null;

      // PsychEngine Lua runtime, sprites, tweens, timers & BG/FG overlays
      this.luaRuntimes = [];
      this.luaSprites = new Map();
      this.tweens = new Map();
      this.luaTimers = new Map();
      this.pressedKeys = new Set();
      this.justPressedKeys = new Set();
      this.justReleasedKeys = new Set();
      this.debugOverlayVisible = false;
      this.debugFps = 0;
      this.debugLastFrameMs = 0;
      this.modDebugUnknownApis = new Set();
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
      this.gameOverSettings = { characterName: null, deathSoundName: null };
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
        try {
          this.update(dt, now / 1000);
          this.render(now / 1000);
        } catch (error) {
          const message = String(error?.stack || error);
          if (message !== this._lastFrameError) {
            this._lastFrameError = message;
            console.error('[Game frame]', error);
          }
        } finally {
          requestAnimationFrame(tick);
        }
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
      this._disposeCodenameScripts();
      this.song = song;
      this.difficulty = difficulty;
      this.gameOverSettings = { characterName: null, deathSoundName: null };
      this._gameOverTimer = 0;
      this._gameOverToken = (this._gameOverToken || 0) + 1;
      this.useCustomAudio = useCustomAudio;
      this.liveBpmOverride = null;
      this.tempoOverrideAnchor = null;
      const baseChart = customChartOverride || song.buildChart(difficulty);
      this.chart = {
        ...baseChart,
        notes: this._transformChartLanes(baseChart.notes),
        events: Array.isArray(baseChart.events)
          ? baseChart.events.map((ev) => ({ ...ev, fired: false }))
          : [],
      };
      this.chart.notes.sort((a, b) => a.time - b.time);
      this.chart.events.sort((a, b) => a.time - b.time);
      this._noteCursor = 0;
      this._eventCursor = 0;
      this._lastChartTime = -Infinity;
      this._noteEndPrefix = [];
      let latestEnd = -Infinity;
      for (const n of this.chart.notes) {
        latestEnd = Math.max(latestEnd, n.time + (n.sustain || 0));
        this._noteEndPrefix.push(latestEnd);
      }
      for (const note of this.chart.notes) {
        note.sustainTicks = [];
        note.nextSustainTick = 0;
        if (!(note.sustain > 0)) continue;
        const end = note.time + note.sustain;
        let tick = note.time;
        while (tick < end && note.sustainTicks.length < 100000) {
          const interval = 60000 / this._tempoPosition(tick).bpm / 4;
          if (!Number.isFinite(interval) || interval <= 0) break;
          tick += interval;
          if (tick <= end + 0.001) note.sustainTicks.push({ time: tick, duration: interval });
        }
      }
      this.gfSpeed = 1;
      this.gfDanceLeft = false;
      this.camZoomBoost = 0;
      this.hudZoomBoost = 0;
      this.flashAlpha = 0;
      this.flashDuration = 1 / 1.8;
      this.cameraOverrideFocus = null;
      this.cameraOverrideWorld = null;
      this.dynamicScrollSpeed = null;
      this.liveBpmOverride = null;
      this.tempoOverrideAnchor = null;
      this.luaSprites = new Map();
      this.tweens = new Map();
      this.luaTimers = new Map();
      this.pressedKeys = new Set();
      this.justPressedKeys = new Set();
      this.justReleasedKeys = new Set();
      this.debugOverlayVisible = false;
      this.debugFps = 0;
      this.debugLastFrameMs = 0;
      this.modDebugUnknownApis = new Set();
      this.noteAngleOffsets = [0, 0, 0, 0, 0, 0, 0, 0];
      this.noteAlphaOverrides = [1, 1, 1, 1, 1, 1, 1, 1];
      this.noteYOffsets = [0, 0, 0, 0, 0, 0, 0, 0];
      this.luaRuntimes = [];
      this.hxRuntimes = [];
      this._hxTimers = [];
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
          offsetX: 0,
          offsetY: 0,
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
      this.lastDanceBeatIndex = -1;
      this._songEnding = false;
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
      this._cnHideCountdown = false;
      this._initModLua();
      this._initCodenameHScript();
      // GPU texture warm-up during countdown so mid-song character swaps never stall a frame
      this._warmUpModTextures();

      window.FangAudio.stop();
      this._cnCountdownStarted = false;
      this._cnCountdownIndex = null;
      if (!this._cnCutscenePending) this._beginCodenameCountdown();
      this._pushHud();
    }

    _beginCodenameCountdown() {
      this._cnCountdownStarted = true;
      if (this.hxRuntimes?.some(rt => !rt.closed && typeof rt.hooks.onCountdown === 'function')) {
        this._cnCountdownIndex = 0;
        this._cnCountdownLength = Math.max(4, Number(this._cnShared.introLength) || 4);
        this._dispatchCodenameCountdown();
      } else {
        this._cnCountdownIndex = null;
        window.FangAudio.playCountdownTick(3);
      }
    }

    _dispatchCodenameCountdown() {
      const event = { swagCounter: this._cnCountdownIndex, soundPath: undefined, spritePath: undefined,
        cancelled: false, cancel() { this.cancelled = true; } };
      this._hxCallAll('onCountdown', event);
      this._hxCallAll('onPostCountdown', event);
      this._cnHideCountdown = event.spritePath === null || event.cancelled;
      if (event.cancelled) { this._cnCountdownIndex = this._cnCountdownLength; this.countdownTimer = 0; return; }
      if (event.soundPath !== null && this._cnCountdownIndex > 0) window.FangAudio.playCountdownTick(Math.max(0, 4 - this._cnCountdownIndex));
      this.countdownValue = Math.max(0, 3 - this._cnCountdownIndex);
      this.countdownTimer = Math.max(0.1, 60 / (this.song.bpm || 120));
    }

    handleRawKeyDown(key) {
      const k = String(key || '').toUpperCase();
      if (!k) return;
      if (!this.pressedKeys.has(k)) this.justPressedKeys.add(k);
      this.pressedKeys.add(k);
    }

    handleRawKeyUp(key) {
      const k = String(key || '').toUpperCase();
      if (!k) return;
      this.pressedKeys.delete(k);
      this.justReleasedKeys.add(k);
    }

    pause() {
      if (this.mode !== 'playing') return;
      this.mode = 'paused';
      window.FangAudio.pause();
      this._luaCallAll('onPause');
      this._hxCallAll('onGamePause');
      this._openCodenamePauseScript();
    }

    resume() {
      if (this.mode !== 'paused') return;
      this._closeCodenamePauseScript();
      this.mode = 'playing';
      window.FangAudio.resume(this.useCustomAudio);
      this._luaCallAll('onResume');
      this._hxCallAll('onSubstateClose');
    }

    get hasCustomPause() { return Boolean(this._cnPauseRuntime && this._cnPauseCancelled); }

    handlePauseControl(code) {
      if (!this.hasCustomPause) return false;
      if (code === 'ArrowUp' || code === 'KeyW') this._cnPauseControls.UP_P = this._cnPauseControlApi.UP_P = true;
      else if (code === 'ArrowDown' || code === 'KeyS') this._cnPauseControls.DOWN_P = this._cnPauseControlApi.DOWN_P = true;
      else if (code === 'Enter' || code === 'Space') this._cnPauseControls.ACCEPT = this._cnPauseControlApi.ACCEPT = true;
      else return false;
      return true;
    }

    _openCodenamePauseScript() {
      if (!window.FangHScript || !this.song?.pauseScripts?.length || !this._cnScriptApi) return;
      const configured = String(this._cnScriptApi.PauseSubState?.script || '').replace(/\\/g, '/').toLowerCase().replace(/\.hx$/i, '');
      if (!configured) return;
      const definition = this.song.pauseScripts.find(script => {
        const path = String(script.name || '').replace(/\\/g, '/').toLowerCase().replace(/\.hx$/i, '');
        return path === configured || path.endsWith('/' + configured);
      });
      if (!definition) return;
      const thisGame = this;
      let rt = null;
      this._cnPauseControlApi = { UP_P: false, DOWN_P: false, ACCEPT: false };
      const api = {
        ...this._cnScriptApi,
        controls: this._cnPauseControlApi,
        menuItems: ['Resume', 'Restart', 'Exit to menu'],
        curSelected: 0,
        selectOption() {
          const index = Number(rt?.state?.().curSelected) || 0;
          const option = api.menuItems[index];
          if (option) thisGame.cb.onCodenamePauseOption?.(option);
        },
      };
      rt = window.FangHScript.createRuntime(definition.code, api, this._cnPublicNames || []);
      rt.scriptName = definition.name;
      if (!rt.ok) return;
      this._cnPauseAddedSprites = [];
      this._cnPauseAddedTexts = [];
      const event = { cancelled: false, music: null, cancel() { this.cancelled = true; } };
      this._cnPauseRuntime = rt;
      rt.call('create', event);
      this._cnPauseCancelled = Boolean(event.cancelled);
      rt.call('postCreate');
    }

    _closeCodenamePauseScript() {
      this._cnPauseRuntime?.call('destroy');
      this._cnPauseRuntime = null;
      this._cnPauseCancelled = false;
      this._cnPauseControlApi = null;
      for (const tag of this._cnPauseAddedSprites || []) this.luaSprites?.delete(tag);
      for (const tag of this._cnPauseAddedTexts || []) this.luaTexts?.delete(tag);
      this._cnPauseAddedSprites = [];
      this._cnPauseAddedTexts = [];
    }

    stopToMenu() {
      this._disposeCodenameScripts();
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

      const first = lowerNoteBound(this.chart.notes, songTime - JUDGE.SHIT);
      const end = lowerNoteBound(this.chart.notes, songTime + JUDGE.SHIT + 1);
      for (let i = first; i < end; i++) {
        const n = this.chart.notes[i];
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

    _playChartCharacters(note, animation) {
      const side = note.gfNote ? 'gf' : note.side === 'player' ? 'player' : 'opp';
      const primaryLine = this.chart.primaryLines?.[side];
      if (note.lineIndex == null || primaryLine == null || note.lineIndex === primaryLine) {
        const sprite = side === 'gf' ? this.song.gfSprite : side === 'player' ? this.song.playerSprite : this.song.oppSprite;
        if (sprite) sprite.play(animation, true);
        if (side === 'gf') this.gfPoseTimer = Math.max(this.gfPoseTimer, 0.6);
      }
      for (const extra of this.song.extraSprites || []) {
        if (extra.side !== side || (note.lineIndex != null && extra.lineIndex !== note.lineIndex)) continue;
        extra.sprite.play(animation, true);
        extra.poseTimer = Math.max(0.5, (extra.sprite.atlas?.singDuration || 4) * 15 / (this.liveBpmOverride || this.song.bpm || 120));
      }
    }

    _codenameNoteEvent(note, lane = 0, isSustainNote = false, healthGain = 0) {
      if (!note) note = { lane, side: 'player', lineIndex: this.chart?.primaryLines?.player, sustain: 0 };
      const direction = note?.lane ?? lane;
      if (note && this.hxRuntimes?.length) {
        note.strumID = direction;
        note.direction = direction;
        // `sustain` is the total hold duration on the note head. Psych's
        // isSustainNote only means an individual sustain segment, so marking
        // the head here makes common mod callbacks cancel its sing animation.
        note.isSustainNote = Boolean(isSustainNote);
        note.noteType = note.fnfNoteType || '';
        note.strumLine = this._cnStrumLines?.[note.lineIndex] ||
          (note.side === 'player' ? this.cnPlayerStrums : this.cnCpuStrums);
      }
      return {
        note: note || null,
        direction,
        strumID: direction,
        lane: direction,
        noteType: note?.fnfNoteType || '',
        isSustainNote: Boolean(isSustainNote),
        characters: note?.strumLine?.characters || [],
        healthGain: Number(healthGain) || 0,
        animCancelled: false,
        animSuffix: '',
        cancelled: false,
        cancel() { this.cancelled = true; },
        cancelAnim() { this.animCancelled = true; },
      };
    }

    _hitPlayerNote(note, absDiff, signedDiff = 0) {
      note.hit = true;
      this._cnStrumLines?.[note.lineIndex]?.onHit?.dispatch(note);
      const baseHealthGain = absDiff <= JUDGE.SICK ? 0.032
        : absDiff <= JUDGE.GOOD ? 0.022
          : absDiff <= JUDGE.BAD ? 0.005 : 0;
      const event = this._codenameNoteEvent(note, note.lane, false, baseHealthGain);
      this._hxCallAll('onNoteHit', event);
      this._hxCallAll('onPlayerHit', event);
      if (event.cancelled) {
        note.sustainComplete = true;
        return;
      }
      if (note.sustain > 80) note.sustainHeld = true;

      const isGold = note.noteType === 'gold';
      let judge = 'SHIT';
      let color = '#ff944d';
      let baseScore = 50;
      let healthGain = baseHealthGain;
      let feverGain = 2;

      if (absDiff <= JUDGE.SICK) {
        judge = isGold ? 'GOLD!!' : 'SICK!!';
        color = isGold ? '#ffde3b' : '#00e5ff';
        baseScore = 350;
        feverGain = 7;
        this.counts.sick++;
      } else if (absDiff <= JUDGE.GOOD) {
        judge = 'GOOD!';
        color = isGold ? '#ffde3b' : '#76ff33';
        baseScore = 200;
        feverGain = 4.5;
        this.counts.good++;
      } else if (absDiff <= JUDGE.BAD) {
        judge = 'BAD';
        color = '#ffde3b';
        baseScore = 100;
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
      const scriptHealthDelta = (Number(event.healthGain) || 0) - baseHealthGain;
      this.health = Math.min(1, Math.max(0, this.health + healthGain + scriptHealthDelta));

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
      const altSuf = event.animSuffix || (note.altAnim ? '-alt' : '');
      this.playerPose = poses[note.lane];
      const plyBpm = this._tempoPosition?.(this._getEffectiveTimeMs())?.bpm || this.liveBpmOverride || this.song.bpm;
      const plySingSec = ((this.song.playerSprite?.atlas?.singDuration || 4.0) * (60 / plyBpm)) * 0.25;
      this.playerPoseTimer = Math.max(0.5, plySingSec);

      if (!event.animCancelled && !note.noAnim && !this.customNoteNoAnim.has(note.fnfNoteType)) {
        this._playChartCharacters(note, psychSing[note.lane] + altSuf);
      }
      this._luaCallAll('goodNoteHit', 0, note.lane, note.fnfNoteType || '', note.sustain > 0);
      this._hxCallAll('onPostNoteHit', event);
      this._hxCallAll('onPostPlayerHit', event);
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
      this._dispatchCodenameRating(this.popups[this.popups.length - 1]);

      if (absDiff <= JUDGE.SICK) this.screenShake = Math.max(this.screenShake, 2.5);
    }

    _registerMiss(lane, ghostPenalty = false, note = null, isSustainNote = false) {
      const healthLoss = ghostPenalty ? 0.032 : 0.055;
      const event = this._codenameNoteEvent(note, lane, isSustainNote, -healthLoss);
      this._hxCallAll('onPlayerMiss', event);
      if (event.cancelled) return;
      this.counts.miss++;
      this.combo = 0;
      this.health = Math.max(0, this.health + (Number(event.healthGain) || 0));
      this.playerPose = 'miss';
      this.playerPoseTimer = 1.0;
      if (this.song.playerSprite && !event.animCancelled) {
        const missAnim = event.animSuffix
          ? (['singLEFT', 'singDOWN', 'singUP', 'singRIGHT'][lane] || 'singLEFT') + event.animSuffix
          : ['singLEFTmiss', 'singDOWNmiss', 'singUPmiss', 'singRIGHTmiss'][lane] || 'miss';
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
      this._dispatchCodenameRating(this.popups[this.popups.length - 1]);

      if ((this.health <= 0 || this.modifiers.suddenDeath) && !this.modifiers.noFail && !this.settings.botplay) {
        this._finishSong(false);
      }
    }

    _dispatchCodenameRating(popup) {
      if (!this.hxRuntimes?.some(rt => !rt.closed && (rt.hooks.onRatingsShown || rt.hooks.onPostRatingsShown))) return;
      const sprite = {
        get x() { return popup.x; }, set x(v) { popup.x = Number(v) || 0; },
        get y() { return popup.y; }, set y(v) { popup.y = Number(v) || 0; },
        get alpha() { return popup.life / popup.maxLife; }, set alpha(v) { popup.life = popup.maxLife * Math.max(0, Math.min(1, Number(v) || 0)); },
        scale: { get x() { return popup.scale; }, set x(v) { popup.scale = Number(v) || 0; },
          get y() { return popup.scale; }, set y(v) { popup.scale = Number(v) || 0; },
          set(x, y) { popup.scale = Number(x) || 0; if (y != null) popup.scaleY = Number(y) || 0; } },
        camera: null,
        screenCenter(axis) { if ((Number(axis) & 1) !== 0) popup.x = 640; if ((Number(axis) & 2) !== 0) popup.y = 360; return this; },
        kill() { popup.life = 0; },
      };
      const event = {
        ratingSprite: sprite, numberSprite: null, playTween: true, displayCombo: true,
        ratingScale: popup.scale, numScale: 1, numSpacing: 30, acceleration: 0,
        position: { get x() { return popup.x; }, set x(v) { popup.x = Number(v) || 0; },
          get y() { return popup.y; }, set y(v) { popup.y = Number(v) || 0; },
          set(x, y) { popup.x = Number(x) || 0; popup.y = Number(y) || 0; } },
        velocity: { set(x = 0, y = 0) { popup.vx = Number(x) || 0; popup.vy = Number(y) || 0; } },
      };
      this._hxCallAll('onRatingsShown', event);
      popup.scale = Number(event.ratingScale) || popup.scale;
      this._hxCallAll('onPostRatingsShown', event);
    }

    _finishSong(cleared) {
      if (this._songEnding) return;
      if (!cleared) {
        if (this.mode === 'gameover' || this.mode === 'results') return;
        this._beginGameOver();
        return;
      }
      this._songEnding = true;
      const endEvent = {
        cancelled: false,
        cancel() { this.cancelled = true; },
      };
      if (this._cnScriptApi?.hits) Object.assign(this._cnScriptApi.hits, this.counts);
      this._hxCallAll('onSongEnd', endEvent);
      if (endEvent.cancelled || this.mode !== 'playing') return;
      for (const script of this.song?.hxEndScripts || []) {
        const runtime = window.FangHScript?.createRuntime(script.code, {
          ...this._cnScriptApi,
          close() {}, disableScript() {},
        }, this._cnPublicNames || []);
        if (!runtime?.ok) continue;
        runtime.scriptName = script.name;
        this.hxRuntimes.push(runtime);
        runtime.call('create');
        if (this.mode !== 'playing') return;
      }
      if (this.mode !== 'playing') return;
      this._showResults(true);
    }

    _beginGameOver() {
      this._disposeCodenameScripts();
      window.FangAudio.stop();
      this.mode = 'gameover';
      this._gameOverTimer = 1.65;
      const token = ++this._gameOverToken;
      const playDeath = sprite => {
        if (!sprite) return;
        const anim = ['firstDeath', 'death', 'deathLoop', 'idle'].find(name => sprite.hasAnim?.(name));
        if (anim) sprite.play(anim, true);
      };
      const characterName = String(this.gameOverSettings.characterName || '').trim();
      if (characterName && this.song) {
        const setCharacter = sprite => {
          if (!sprite || token !== this._gameOverToken || this.mode !== 'gameover') return;
          const previous = this.song.playerSprite;
          this.song.playerSprite = sprite;
          if (previous?.scale && sprite.scale) sprite.scale = previous.scale;
          playDeath(sprite);
          this._warmGpuImage(sprite.atlas?.img);
        };
        const cached = this.song.getCachedCharacter?.(characterName);
        if (cached) setCharacter(cached);
        else if (typeof this.song.resolveCharacter === 'function') {
          Promise.resolve(this.song.resolveCharacter(characterName)).then(setCharacter).catch(() => {});
        }
      } else {
        playDeath(this.song?.playerSprite);
      }
      const soundName = String(this.gameOverSettings.deathSoundName || '').trim();
      if (soundName) this.song?.modAssets?.playSound?.(soundName, 1);
    }

    _showResults(cleared) {
      if (this.mode === 'results') return;
      this._disposeCodenameScripts();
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
          gameOver: cleared ? null : { ...this.gameOverSettings },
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

    _tempoPosition(time) {
      const base = Number(this.song?.bpm) > 0 ? Number(this.song.bpm) : 120;
      let bpm = base, anchorTime = 0, anchorStep = 0;
      for (const change of this.chart?.bpmChanges || []) {
        if (change.time > time || !(change.bpm > 0)) break;
        anchorStep += (change.time - anchorTime) / (60000 / bpm / 4);
        anchorTime = change.time;
        bpm = change.bpm;
      }
      if (this.tempoOverrideAnchor && time >= this.tempoOverrideAnchor.time) {
        const anchor = this.tempoOverrideAnchor;
        return { bpm: this.liveBpmOverride, step: anchor.step + (time - anchor.time) / (60000 / this.liveBpmOverride / 4) };
      }
      return { bpm, step: anchorStep + (time - anchorTime) / (60000 / bpm / 4) };
    }

    _dispatchCrossedSteps(stepIdx) {
      // Deliver crossed steps in order when a slow frame spans several steps.
      // A backward seek resumes at the new position.
      if (stepIdx < this.lastStepIndex) {
        this.lastStepIndex = stepIdx - 1;
        this.lastBeatIndex = Math.floor(stepIdx / 4) - 1;
        this.lastDanceBeatIndex = Math.floor(stepIdx / 4) - 1;
      }
      for (let step = this.lastStepIndex + 1; step < stepIdx; step++) {
        this.lastStepIndex = step;
        this._luaCallAll('onStepHit');
        this._hxCallAll('stepHit', step);
        if (step % 4 === 0) {
          const beat = Math.floor(step / 4);
          this.lastBeatIndex = beat;
          this._luaCallAll('onBeatHit');
          this._hxCallAll('beatHit', beat);
        }
      }
    }

    update(dt, timeSec) {
      this._frameDeltaSeconds = Math.max(0, Number(dt) || 0);
      if (this.mode === 'gameover') {
        this._gameOverTimer -= dt;
        this.song?.playerSprite?.update?.(dt);
        if (this._gameOverTimer <= 0) this._showResults(false);
        return;
      }
      this._cnFollowWritten = false;
      if (this._cnFollowBase) this._cnFollowPoint = { ...this._cnFollowBase };
      const animRate = this.mode === 'playing' ? (this.modifiers.playbackRate || 1.0) : 1.0;
      this.beatPulse = Math.max(0, this.beatPulse - dt * 3.8);
      this.playerPoseTimer = Math.max(0, this.playerPoseTimer - dt * animRate);
      this.oppPoseTimer = Math.max(0, this.oppPoseTimer - dt * animRate);
      this.gfPoseTimer = Math.max(0, this.gfPoseTimer - dt * animRate);
      this.screenShake = Math.max(0, this.screenShake - dt * 22);
      this.camZoomBoost *= Math.pow(0.95, dt * 60);
      this.hudZoomBoost *= Math.pow(0.95, dt * 60);
      this.flashAlpha = Math.max(0, this.flashAlpha - dt / (this.flashDuration || 1 / 1.8));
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
        if (this._cnCutscenePending > 0) {
          this._updateCutsceneTime(dt);
          this._hxCallAll('update', dt);
          this._hxCallAll('postUpdate', dt);
          return;
        }
        if (!this._cnCountdownStarted) this._beginCodenameCountdown();
        this.countdownTimer -= dt;
        if (this.countdownTimer <= 0) {
          if (this._cnCountdownIndex != null && ++this._cnCountdownIndex < this._cnCountdownLength) {
            this._dispatchCodenameCountdown();
            return;
          }
          if (this._cnCountdownIndex != null) this.countdownValue = 0;
          this.countdownValue--;
          this.beatPulse = 1.0;
          if (this.countdownValue >= 0) {
            window.FangAudio.playCountdownTick(this.countdownValue);
            this._luaCallAll('onCountdownTick', 3 - this.countdownValue);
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
            this._luaCallAll('onCountdownTick', 4);
            this._luaCallAll('onSongStart');
            this._hxCallAll('onSongStart');
          }
        }
        return;
      }

      if (this.mode === 'paused') {
        if (this._cnPauseRuntime) {
          this._updateTweens(dt);
          this.luaSprites?.forEach(sp => {
            if (!sp.animated || !sp.anims || !sp.curAnim) return;
            const anim = sp.anims[sp.curAnim];
            if (!anim?.frames?.length || anim.frames.length < 2) return;
            sp.timer += dt;
            const frameDuration = 1 / (anim.fps || 24);
            const advance = Math.floor(sp.timer / frameDuration);
            if (advance <= 0) return;
            sp.timer -= advance * frameDuration;
            sp.frameIdx = anim.loop ? (sp.frameIdx + advance) % anim.frames.length : Math.min(anim.frames.length - 1, sp.frameIdx + advance);
          });
          this._cnPauseRuntime.call('update', dt);
          this._cnPauseRuntime.call('postUpdate', dt);
        }
        this._cnPauseControls = { UP_P: false, DOWN_P: false, ACCEPT: false };
        if (this._cnPauseControlApi) Object.assign(this._cnPauseControlApi, this._cnPauseControls);
        return;
      }

      if (this.mode !== 'playing' || !this.chart) return;

      const songTime = this._getEffectiveTimeMs();
      // Mid-song BPM change support (PsychEngine)
      const tempo = this._tempoPosition(songTime);
      const currentBpm = tempo.bpm;
      const stepIdx = Math.floor(tempo.step + 0.00001);
      if (songTime >= 0) this._dispatchCrossedSteps(stepIdx);
      if (stepIdx !== this.lastStepIndex && songTime >= 0) {
        this.lastStepIndex = stepIdx;
        this._luaCallAll('onStepHit');
        this._hxCallAll('stepHit', stepIdx);
      }
      const beatIdx = Math.floor(stepIdx / 4);
      if (beatIdx !== this.lastDanceBeatIndex && songTime >= 0) {
        this.lastDanceBeatIndex = beatIdx;
        // Characters dance on even beats unless they use danceLeft/danceRight pairs
        if (this.song.gfSprite && this.gfPoseTimer <= 0) {
          const usesPairs = this.song.gfSprite.usesDancePairs ? this.song.gfSprite.usesDancePairs() : false;
          const interval = usesPairs ? Math.max(1, this.gfSpeed) : Math.max(2, this.gfSpeed * 2);
          if (beatIdx % interval === 0) {
            this.gfDanceLeft = !this.gfDanceLeft;
            this.song.gfSprite.dance(this.gfDanceLeft);
          }
        }
        if (this.song.playerSprite && this.playerPoseTimer <= 0 && beatIdx % 2 === 0) {
          const p = this.song.playerSprite;
          const pIdle = p.anim === 'idle' || p.anim === `idle${p.idleSuffix || ''}`;
          if (!pIdle || p.finished || p.usesDancePairs?.()) p.dance(beatIdx % 4 === 0);
        }
        if (this.song.oppSprite && this.oppPoseTimer <= 0 && beatIdx % 2 === 0) {
          const o = this.song.oppSprite;
          const oIdle = o.anim === 'idle' || o.anim === `idle${o.idleSuffix || ''}`;
          if (!oIdle || o.finished || o.usesDancePairs?.()) o.dance(beatIdx % 4 === 0);
        }
        if (Array.isArray(this.song.extraSprites)) {
          for (const ex of this.song.extraSprites) {
            if (ex.sprite && ex.poseTimer <= 0) {
              const s = ex.sprite;
              const sIdle = s.anim === 'idle' || s.anim === `idle${s.idleSuffix || ''}`;
              if (!sIdle || s.finished || s.usesDancePairs?.()) s.dance(beatIdx % 4 === 0);
            }
          }
        }
        this.luaSprites.forEach((sp) => {
          if (!sp.beatAnimated || !sp.anims || beatIdx % sp.beatInterval !== 0) return;
          if (sp.anims.danceLeft && sp.anims.danceRight) {
            sp.beatAlternate = !sp.beatAlternate;
            sp.curAnim = sp.beatAlternate ? 'danceLeft' : 'danceRight';
          }
          sp.frameIdx = 0;
          sp.timer = 0;
        });
      }
      if (beatIdx !== this.lastBeatIndex && songTime >= 0) {
        this.lastBeatIndex = beatIdx;
        this.beatPulse = beatIdx % Math.max(1, this.camZoomModulo) === 0
          ? (this.feverActive ? 1.1 : this.camZoomStrength) : 0;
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
          if (tw.delay > 0) {
            const used = Math.min(tw.delay, dt);
            tw.delay -= used;
            if (used === dt) continue;
            tw.t += dt - used;
          } else tw.t += dt;
          const p = Math.min(1, tw.t / tw.dur);
          const eased = cameraEase(tw.ease, p);
          for (const k of tw.keys) {
            tw.target[k] = tw.from[k] + (tw.props[k] - tw.from[k]) * eased;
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
              if (typeof tw.onComplete === 'function') tw.onComplete(tw);
            }
          }
        }
      }
      this._updateCodenameTimers(dt);
      if (Array.isArray(this.song.extraSprites)) {
        for (const ex of this.song.extraSprites) {
          if (ex.poseTimer > 0) ex.poseTimer = Math.max(0, ex.poseTimer - dt * animRate);
          if (ex.sprite) ex.sprite.update(dt);
        }
      }
      this._luaCallAll('onUpdate', dt);
      this.justPressedKeys.clear();
      this.justReleasedKeys.clear();
      this._hxCallAll('update', dt);
      this._hxCallAll('postUpdate', dt);
      this.luaSprites.forEach((sp) => {
        if (sp.velocityX || sp.velocityY) {
          sp.x += (sp.velocityX || 0) * dt;
          sp.y += (sp.velocityY || 0) * dt;
        }
        if (!sp.animated || !sp.anims || !sp.curAnim) return;
        const a = sp.anims[sp.curAnim];
        if (!a || !a.frames || a.frames.length <= 1) return;
        sp.timer += dt;
        const fd = 1 / (a.fps || 24);
        if (sp.timer >= fd) {
          const adv = Math.floor(sp.timer / fd);
          sp.timer -= adv * fd;
          const previous = sp.frameIdx;
          if (a.loop) sp.frameIdx = (sp.frameIdx + adv) % a.frames.length;
          else sp.frameIdx = Math.min(a.frames.length - 1, sp.frameIdx + adv);
          if (previous !== sp.frameIdx) sp.onFrameChange?.forEach(fn => {
            try { fn(sp.curAnim, sp.frameIdx, sp.frameIdx); } catch (e) { console.warn(e); }
          });
        }
      });

      // Fire PsychEngine Events on exact timestamp
      if (songTime < this._lastChartTime) {
        this._noteCursor = 0;
        this._eventCursor = 0;
      }
      this._lastChartTime = songTime;
      if (this.chart.events && this.chart.events.length) {
        while (this._eventCursor < this.chart.events.length && this.chart.events[this._eventCursor].time <= songTime) {
          const ev = this.chart.events[this._eventCursor++];
          if (ev.fired) continue;
          ev.fired = true;
          this._executePsychEvent(ev);
        }
      }

      // Advance custom FNF Sparrow sprite animations at real-time FPS (not slowed down on low playbackRate)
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

      for (let i = this._noteCursor || 0; i < this.chart.notes.length; i++) {
        const n = this.chart.notes[i];
        if (n.time > songTime + JUDGE.SHIT) break;
        if (n.side === 'opp') {
          if (!n.hit && songTime >= n.time) {
            n.hit = true;
            this._cnStrumLines?.[n.lineIndex]?.onHit?.dispatch(n);
            this.oppPose = poses[n.lane];
            const oppSingSec = ((this.song.oppSprite?.atlas?.singDuration || 4.0) * (60 / currentBpm)) * 0.25;
            this.oppPoseTimer = Math.max(0.5, oppSingSec);
            this.oppReceptorFlash[n.lane] = 1.0;
            const event = this._codenameNoteEvent(n);
            this._hxCallAll('onNoteHit', event);
            this._hxCallAll('onDadHit', event);
            if (event.cancelled) continue;
            if (Number.isFinite(Number(event.healthGain)) && Number(event.healthGain) !== 0) {
              this.health = Math.max(0, Math.min(1, this.health + Number(event.healthGain)));
            }
            if (!event.animCancelled && !n.noAnim && !this.customNoteNoAnim.has(n.fnfNoteType)) {
              const altSuf = event.animSuffix || (n.altAnim ? '-alt' : '');
              this._playChartCharacters(n, psychSing[n.lane] + altSuf);
            }
            activeOppSing = true;
            this._luaCallAll('opponentNoteHit', 0, n.lane, n.fnfNoteType || '', n.sustain > 0);
            this._hxCallAll('onPostNoteHit', event);
            this._hxCallAll('onPostDadHit', event);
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
            this._registerMiss(n.lane, false, n);
            if (this.mode !== 'playing') return;
          }

          if (n.hit && n.sustain > 80 && !n.sustainComplete) {
            const holding = this.settings.botplay || this.laneHeld[n.lane];
            if (holding && songTime <= n.time + n.sustain) {
              activePlayerSing = true;
              this.playerPoseTimer = Math.max(this.playerPoseTimer, 0.55);
            }
            while (n.nextSustainTick < n.sustainTicks.length && songTime >= n.sustainTicks[n.nextSustainTick].time) {
              const tick = n.sustainTicks[n.nextSustainTick++];
              if (holding) {
                const seconds = tick.duration / 1000;
                this.score += Math.round(140 * seconds * (this.feverActive ? 2 : 1));
                this.health = Math.min(1, this.health + 0.028 * seconds);
              } else {
                this._registerMiss(n.lane, false, n, true);
                if (this.mode !== 'playing') return;
              }
            }
            if (songTime > n.time + n.sustain) n.sustainComplete = true;
          }
        }
      }

      while (this._noteCursor < this.chart.notes.length) {
        const n = this.chart.notes[this._noteCursor];
        if (!(n.missed || (n.hit && (!n.sustain || n.sustainComplete || songTime > n.time + n.sustain)))) break;
        this._noteCursor++;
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
          const s = sprite?.scale || sprite?.atlas?.scale || 1.0;
          const mw = (sprite?.atlas?.refWidth || fallbackW) * s * 0.5;
          const mh = (sprite?.atlas?.refHeight || fallbackH) * s * 0.5;
          return [cp.x + mw, cp.y + mh];
        };

        // Subtle directional camera offset for Codename Engine stages (matches stage_cammovement.hx)
          const dirOffset = (pose) => {
          if (!sd.isCodenameStage || this._hasCameraMoveHook) return [0, 0];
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
            wx = gx + gCam[0] + hxOffs.gf[0] + (this.cnCam.offsetX || 0);
            wy = gy + gCam[1] + hxOffs.gf[1] + (this.cnCam.offsetY || 0);
          } else if (curTarget === 1) {
            const [bx, by] = getCharMid(this.song.playerSprite, this.charProps.boyfriend, 400, 450);
            const pCam = this.song.playerSprite?.atlas?.cameraPosition || [0, 0];
            const [dx, dy] = this.playerPoseTimer > 0.1 ? dirOffset(this.playerPose) : [0, 0];
            wx = bx + pCam[0] + hxOffs.bf[0] + (this.cnCam.offsetX || 0) + dx;
            wy = by + pCam[1] + hxOffs.bf[1] + (this.cnCam.offsetY || 0) + dy;
          } else {
            const [ox, oy] = getCharMid(this.song.oppSprite, this.charProps.dad, 400, 450);
            const oCam = this.song.oppSprite?.atlas?.cameraPosition || [0, 0];
            const [dx, dy] = this.oppPoseTimer > 0.1 ? dirOffset(this.oppPose) : [0, 0];
            wx = ox + oCam[0] + hxOffs.dad[0] + (this.cnCam.offsetX || 0) + dx;
            wy = oy + oCam[1] + hxOffs.dad[1] + (this.cnCam.offsetY || 0) + dy;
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
          wx = bx - 100 + sd.cameraBoyfriend[0] - pCam[0];
          wy = by - 100 + sd.cameraBoyfriend[1] + pCam[1];
        } else {
          const [ox, oy] = getCharMid(this.song.oppSprite, this.charProps.dad, 400, 450);
          const oCam = this.song.oppSprite?.atlas?.cameraPosition || [0, 0];
          wx = ox + 150 + sd.cameraOpponent[0] + oCam[0];
          wy = oy - 100 + sd.cameraOpponent[1] + oCam[1];
        }
        if (sd.isCodenameStage && !this.cameraOverrideWorld) {
          this._cnFollowBase = { x: wx, y: wy };
          if (this._cnFollowWritten && this._cnFollowPoint) {
            wx = this._cnFollowPoint.x;
            wy = this._cnFollowPoint.y;
          }
        }
        if (sd.isCodenameStage && this._hasCameraMoveHook && !this.cameraOverrideWorld) {
          const side = this.cnCam?.target === 1 ? 'player' : this.cnCam?.target === 2 ? 'gf' : 'opp';
          const lineIndex = this.chart.primaryLines?.[side];
          const move = { position: { x: wx, y: wy }, strumLine: this._cnStrumLines?.[lineIndex] || null, cancelled: false };
          this._hxCallAll('onCameraMove', move);
          if (!move.cancelled) { wx = move.position.x; wy = move.position.y; }
        }
        const codenameFollowLerp = Math.max(0, Math.min(1,
          Number(this._cnScriptApi?.camGame?.followLerp ?? 0.04) || 0));
        let camLerp = sd.isCodenameStage
          ? (1 - Math.pow(1 - codenameFollowLerp, dt * 60))
          : Math.min(1, dt * 3.0 * (sd.cameraSpeed || 1.0));
        if (sd.isCodenameStage && this.cnCam?.movement && !this.cameraOverrideWorld) {
          const move = this.cnCam.movement;
          move.elapsed += dt;
          const p = Math.min(1, move.elapsed / move.duration);
          const e = cameraEase(move.ease, p);
          this.camWorldX = move.x + (wx - move.x) * e;
          this.camWorldY = move.y + (wy - move.y) * e;
          if (p >= 1) this.cnCam.movement = null;
          camLerp = 0;
        }
        this.camWorldX += (wx - this.camWorldX) * camLerp;
        this.camWorldY += (wy - this.camWorldY) * camLerp;
      }

      for (let i = this.particles.length - 1; i >= 0; i--) {
        const pt = this.particles[i];
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.vy += 320 * dt;
        pt.life -= dt;
        if (pt.life <= 0) {
          this.particles[i] = this.particles[this.particles.length - 1];
          this.particles.pop();
        }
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

    _updateCutsceneTime(dt) {
      for (const sprite of [this.song?.playerSprite, this.song?.oppSprite, this.song?.gfSprite]) sprite?.update(dt);
      this.luaSprites.forEach((sp) => {
        const anim = sp.anims?.[sp.curAnim];
        if (!sp.animated || !anim?.frames?.length) return;
        sp.timer += dt;
        const frameTime = 1 / (anim.fps || 24);
        const advance = Math.floor(sp.timer / frameTime);
        sp.timer -= advance * frameTime;
        sp.frameIdx = anim.loop ? (sp.frameIdx + advance) % anim.frames.length : Math.min(anim.frames.length - 1, sp.frameIdx + advance);
      });
      for (let i = (this._hxTweens?.length || 0) - 1; i >= 0; i--) {
        const tw = this._hxTweens[i];
        if (tw.canceled) { this._hxTweens.splice(i, 1); continue; }
        if (tw.delay > 0) {
          const used = Math.min(tw.delay, dt);
          tw.delay -= used;
          if (used === dt) continue;
          tw.t += dt - used;
        } else tw.t += dt;
        const p = Math.min(1, tw.t / tw.dur);
        const eased = cameraEase(tw.ease, p);
        for (const key of tw.keys) tw.target[key] = tw.from[key] + (tw.props[key] - tw.from[key]) * eased;
        if (tw.onUpdate) tw.onUpdate();
        if (p >= 1) {
          this._hxTweens.splice(i, 1);
          if (typeof tw.onComplete === 'function') tw.onComplete(tw);
        }
      }
      this._updateCodenameTimers(dt);
    }

    _updateCodenameTimers(dt) {
      for (let i = (this._hxTimers?.length || 0) - 1; i >= 0; i--) {
        const timer = this._hxTimers[i];
        if (timer.canceled) { this._hxTimers.splice(i, 1); continue; }
        timer.elapsed += dt;
        let count = 0;
        while (!timer.canceled && timer.elapsed >= Math.max(0.001, timer.time) && count++ < 32) {
          timer.elapsed -= Math.max(0.001, timer.time);
          try { timer.cb?.(timer); } catch (error) { console.warn('[Codename timer]', error); }
          if (timer.loops > 0 && --timer.loops === 0) { timer.canceled = true; break; }
        }
        if (timer.canceled) this._hxTimers.splice(i, 1);
      }
    }

    _disposeCodenameScripts() {
      this._closeCodenamePauseScript();
      this._hxCallAll('destroy');
      this.hxRuntimes = [];
      this._cnScriptApi = null;
      for (const sound of this._cnSounds || []) sound.destroy();
      this._cnSounds = new Set();
      this._hxTimers = [];
      this._hxTweens = [];
      this._hasCameraMoveHook = false;
    }

    _hxCallAll(fnName, ...args) {
      if (!this.hxRuntimes || !this.hxRuntimes.length) return;
      for (const rt of this.hxRuntimes) {
        if (rt.closed || typeof rt.hooks[fnName] !== 'function') continue;
        if (rt.noteType && ['onNoteHit', 'onPlayerHit', 'onDadHit', 'onPlayerMiss'].includes(fnName) &&
            args[0]?.noteType !== rt.noteType) continue;
        const live = { health: this.health, songScore: this.score, accuracy: this._calcAccuracy() / 100,
          misses: this.counts.miss, combo: this.combo, maxHealth: 1, curCameraTarget: this.cnCam?.target ?? 0,
          accuracyPressedNotes: this.counts.sick + this.counts.good + this.counts.bad + this.counts.shit,
          hits: this._cnScriptApi?.hits,
          curStep: Math.max(0, this.lastStepIndex), curBeat: Math.max(0, this.lastBeatIndex),
          curSection: Math.max(0, Math.floor(this.lastStepIndex / 16)), curBpm: this._tempoPosition(this._getEffectiveTimeMs()).bpm,
          ...this._cnShared };
        for (const key of rt.publicKeys) if (Object.prototype.hasOwnProperty.call(this._cnPublic, key)) live[key] = this._cnPublic[key];
        rt.sync(live);
        rt.call(fnName, ...args);
        const state = rt.state();
        for (const key of rt.publicKeys) {
          if (Object.prototype.hasOwnProperty.call(state, key) && state[key] !== live[key]) this._cnPublic[key] = state[key];
        }
        for (const key of ['camHUD2', 'whitebg', 'introLength', 'doIconBop',
          'defaultCamZoom', 'defaultHudZoom', 'camZoomingInterval', 'camZoomingStrength',
          'strumLineDadZoom', 'strumLineBfZoom', 'strumLineGfZoom', 'forceInstantCamZoom']) {
          if (state[key] != null && state[key] !== live[key]) this._cnShared[key] = state[key];
        }
        if (typeof state.health === 'number' && state.health !== live.health) this.health = Math.max(0, Math.min(1, state.health));
      }
    }

    _initCodenameHScript() {
      this.hxRuntimes = [];
      this._cnShared = {
        camHUD2: null, whitebg: null, startedCountdown: true, introLength: 0, doIconBop: true,
        defaultCamZoom: this.song.stageData?.defaultZoom ?? 1, defaultHudZoom: 1,
        camZoomingInterval: 4, camZoomingStrength: 1,
        strumLineDadZoom: 0, strumLineBfZoom: 0, strumLineGfZoom: 0, forceInstantCamZoom: false,
      };
      this._cnPublic = {};
      this._cnPublicNames = [];
      this._cnStrumLines = null;
      this.cnGameVisible = true;
      this._cnFollowBase = null;
      this._cnFollowPoint = null;
      this._cnFollowWritten = false;
      this._cnCutscenePending = 0;
      this._cnPauseRuntime = null;
      this._cnPauseCancelled = false;
      this._cnPauseControls = { UP_P: false, DOWN_P: false, ACCEPT: false };
      this._cnPauseControlApi = null;
      this._cnPauseAddedSprites = [];
      this._cnPauseAddedTexts = [];
      if (!window.FangHScript || !Array.isArray(this.song.hxScripts) || !this.song.hxScripts.length) return;
      const self = this;
      this.cnPlayerStrums = { strumScale: 1 };
      this.cnCpuStrums = { strumScale: 1 };

      const makeDummy = () => {
        const obj = {
          alpha: 1, x: 0, y: 0, angle: 0, visible: true, order: 0,
          scale: { x: 1, y: 1, set(sx, sy) { this.x = sx; this.y = sy ?? sx; } },
          scrollFactor: { x: 1, y: 1, set(sx, sy) { this.x = sx; this.y = sy ?? sx; } },
          origin: {
          x: 0, y: 0,
          set(ox, oy) { this.x = Number(ox) || 0; this.y = Number(oy ?? ox) || 0; },
        },
          skew: { x: 0, y: 0, set(sx, sy) { this.x = sx; this.y = sy ?? sx; } },
          cameraOffset: { x: 0, y: 0 },
          members: [],
          addShader() {},
          removeShader() {},
          updateHitbox() {},
          clearFormats() {},
          setFormat() {},
          setBorderStyle() {},
          screenCenter() {},
          loadGraphic() { return this; },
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
        get animation() {
          const s = key === 'boyfriend' ? self.song.playerSprite : key === 'gf' ? self.song.gfSprite : self.song.oppSprite;
          return {
            name: s?.anim || '',
            curAnim: s ? { curFrame: s.frameIdx, finished: s.finished } : null,
            get callback() { return s?._animationCallback || null; },
            set callback(fn) { if (s) s._animationCallback = fn; },
          };
        },
        get frame() {
          const s = key === 'boyfriend' ? self.song.playerSprite : key === 'gf' ? self.song.gfSprite : self.song.oppSprite;
          const entry = s?.atlas?.animations?.[s.anim] || s?.atlas?.animations?.idle;
          const frame = entry?.frames?.[Math.min(entry.frames.length - 1, s?.frameIdx || 0)];
          return frame ? { uv: { x: frame.x, y: frame.y, width: frame.w, height: frame.h }, angle: frame.rotated ? 90 : 0 } : null;
        },
        get shader() {
          const s = key === 'boyfriend' ? self.song.playerSprite : key === 'gf' ? self.song.gfSprite : self.song.oppSprite;
          return s?._modShader || null;
        },
        set shader(value) {
          const s = key === 'boyfriend' ? self.song.playerSprite : key === 'gf' ? self.song.gfSprite : self.song.oppSprite;
          if (s) s._modShader = value;
        },
        get visible() { return self.charProps[key]?.hidden !== true; },
        set visible(v) {
          if (!self.charProps[key]) return;
          const cp = self.charProps[key];
          if (!v && !cp.hidden) { cp.savedAlpha = cp.alpha; cp.alpha = 0; }
          if (v && cp.hidden) cp.alpha = cp.savedAlpha ?? 1;
          cp.hidden = !v;
        },
        get curCharacter() {
          return key === 'boyfriend' ? (self.song.playerCharacterName || self.song.playerId || 'bf')
            : key === 'gf' ? (self.song.gfCharacterName || 'gf')
              : (self.song.opponentCharacterName || self.song.opponentId || 'dad');
        },
        get isPlayer() { return key === 'boyfriend'; },
        get iconColor() {
          const sprite = key === 'boyfriend' ? self.song.playerSprite : key === 'gf' ? self.song.gfSprite : self.song.oppSprite;
          const color = String(sprite?.healthBarColor || '');
          const match = color.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i);
          return match ? (Number(match[1]) << 16) | (Number(match[2]) << 8) | Number(match[3]) : 0xffffff;
        },
        get flipX() {
          const sprite = key === 'boyfriend' ? self.song.playerSprite : key === 'gf' ? self.song.gfSprite : self.song.oppSprite;
          return Boolean(sprite?.flipX);
        },
        set flipX(v) {
          const sprite = key === 'boyfriend' ? self.song.playerSprite : key === 'gf' ? self.song.gfSprite : self.song.oppSprite;
          if (sprite) sprite.flipX = Boolean(v);
        },
        get flipY() {
          const sprite = key === 'boyfriend' ? self.song.playerSprite : key === 'gf' ? self.song.gfSprite : self.song.oppSprite;
          return Boolean(sprite?.flipY);
        },
        set flipY(v) {
          const sprite = key === 'boyfriend' ? self.song.playerSprite : key === 'gf' ? self.song.gfSprite : self.song.oppSprite;
          if (sprite) sprite.flipY = Boolean(v);
        },
        get globalCurFrame() {
          const sprite = key === 'boyfriend' ? self.song.playerSprite : key === 'gf' ? self.song.gfSprite : self.song.oppSprite;
          return sprite?.frameIdx || 0;
        },
        get width() {
          const sprite = key === 'boyfriend' ? self.song.playerSprite : key === 'gf' ? self.song.gfSprite : self.song.oppSprite;
          return (sprite?.atlas?.refWidth || 0) * (sprite?.scale || 1);
        },
        get height() {
          const sprite = key === 'boyfriend' ? self.song.playerSprite : key === 'gf' ? self.song.gfSprite : self.song.oppSprite;
          return (sprite?.atlas?.refHeight || 0) * (sprite?.scale || 1);
        },
        globalOffset: { x: 0, y: 0 },
        extraOffset: (() => {
          let x = 0, y = 0;
          return {
            get x() { return x; },
            set x(v) { const n = Number(v) || 0; if (self.charProps[key]) self.charProps[key].x += n - x; x = n; },
            get y() { return y; },
            set y(v) { const n = Number(v) || 0; if (self.charProps[key]) self.charProps[key].y += n - y; y = n; },
            set(a = 0, b = 0) { this.x = a; this.y = b; },
          };
        })(),
        playAnim(anim, force = false) {
          const sprite = key === 'boyfriend' ? self.song.playerSprite : key === 'gf' ? self.song.gfSprite : self.song.oppSprite;
          sprite?.play(anim, force);
        },
        getAnimName() {
          const sprite = key === 'boyfriend' ? self.song.playerSprite : key === 'gf' ? self.song.gfSprite : self.song.oppSprite;
          return sprite?.anim || '';
        },
        setPosition(x, y) { this.x = x; this.y = y; },
        dance() {
          const sprite = key === 'boyfriend' ? self.song.playerSprite : key === 'gf' ? self.song.gfSprite : self.song.oppSprite;
          sprite?.dance(false);
        },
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
          const sc = s?.scale || s?.atlas?.scale || 1;
          const cp = self.charProps[key] || { x: 0, y: 0 };
          const cam = s?.atlas?.cameraPosition || [0, 0];
          return {
            x: cp.x + (s?.atlas?.refWidth || 400) * sc * 0.5 + cam[0],
            y: cp.y + (s?.atlas?.refHeight || 450) * sc * 0.5 + cam[1],
            put() {},
          };
        },
      });

      const wrapSprite = (sp) => ({
        _isFlxSprite: true,
        _rawSprite: sp,
        get order() { return sp.order; },
        set order(v) { sp.order = Number(v) || 0; },
        get alpha() { return sp.alpha; },
        set alpha(v) { sp.alpha = Math.max(0, Math.min(1, Number(v) || 0)); },
        get x() { return sp.x; },
        set x(v) { sp.x = Number(v) || 0; },
        get y() { return sp.y; },
        set y(v) { sp.y = Number(v) || 0; },
        get visible() { return sp.visible; },
        set visible(v) { sp.visible = Boolean(v); },
        get color() { return sp.color ?? 0xffffffff; },
        set color(v) { sp.color = colorString(v); },
        get angle() { return sp.angle || 0; },
        set angle(v) { sp.angle = Number(v) || 0; },
        get zoomFactor() { return sp.zoomFactor ?? 1; },
        set zoomFactor(v) { sp.zoomFactor = Number(v) || 0; },
        get width() { return (sp.img?.width || 1) * Math.abs(sp.scaleX); },
        get height() { return (sp.img?.height || 1) * Math.abs(sp.scaleY); },
        get frameWidth() { return sp.img?.width || 0; },
        get frameHeight() { return sp.img?.height || 0; },
        get clipRect() { return sp.clipRect || null; },
        set clipRect(v) { sp.clipRect = v || null; },
        get onDraw() { return sp.onDraw || null; },
        set onDraw(fn) { sp.onDraw = typeof fn === 'function' ? fn : null; },
        draw() { sp._drawCurrent?.(); return this; },
        get blend() { return sp.blendMode; },
        set blend(v) { sp.blendMode = v || 'source-over'; },
        get shader() { return sp.shader || null; },
        set shader(v) { sp.shader = v; },
        get camera() { return sp.camera; },
        set camera(v) { sp.camera = v === camHUD || v?._hudCamera ? 'hud' : 'game'; },
        scale: {
          get x() { return sp.scaleX; },
          set x(v) { sp.scaleX = Number.isFinite(Number(v)) ? Number(v) : 1; },
          get y() { return sp.scaleY; },
          set y(v) { sp.scaleY = Number.isFinite(Number(v)) ? Number(v) : 1; },
          set(sx, sy) { this.x = sx; this.y = sy ?? sx; },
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
        setPosition(x = 0, y = 0) { this.x = x; this.y = y; },
      });

      const makeCharacter = function (x = 0, y = 0, characterName = '', isPlayer = false) {
        const wanted = String(characterName || '').toLowerCase();
        const candidates = [
          [self.song.playerCharacterName, self.song.playerSprite],
          [self.song.opponentCharacterName, self.song.oppSprite],
          [self.song.gfCharacterName, self.song.gfSprite],
          ...(self.song.extraSprites || []).map(extra => [extra.name, extra.sprite]),
        ];
        let source = candidates.find(([name, sprite]) => sprite && String(name || '').toLowerCase() === wanted)?.[1];
        if (!source && isPlayer) source = self.song.playerSprite;
        if (!source && !wanted) source = self.song.oppSprite || self.song.playerSprite || self.song.gfSprite;
        if (!source?.atlas || !window.FangFnf?.createSpriteController) return makeDummy();

        const atlas = {
          ...source.atlas,
          animations: Object.fromEntries(Object.entries(source.atlas.animations || {}).map(([name, entry]) => [name, {
            ...entry, offsets: Array.isArray(entry.offsets) ? entry.offsets.slice() : [0, 0],
          }])),
        };
        const sprite = window.FangFnf.createSpriteController(atlas);
        sprite.flipX = Boolean(source.flipX);
        sprite.flipY = Boolean(source.flipY);
        let charScale = Number(source.scale) || 1;
        const charScaleView = {
          get x() { return charScale; }, set x(v) { charScale = Number(v) || 1; sprite.scale = charScale; },
          get y() { return charScale; }, set y(v) { charScale = Number(v) || 1; sprite.scale = charScale; },
          set(xScale, yScale = xScale) {
            charScale = Number(xScale) || 1;
            sprite.scale = charScale;
            extra.scaleY = Number(yScale) || 1;
          },
        };
        const extra = {
          name: `${characterName || 'character'}-stage-${self.song.extraSprites?.length || 0}`,
          side: 'stage', lineIndex: -1, sprite, x: Number(x) || 0, y: Number(y) || 0,
          alpha: 1, order: 0, poseTimer: 0, color: null, flipY: false,
        };
        self.song.extraSprites ||= [];
        self.song.extraSprites.push(extra);
        const animOffsets = new Proxy({}, {
          get(_target, anim) {
            const entry = atlas.animations[String(anim)];
            return entry ? {
              get x() { return entry.offsets?.[0] || 0; },
              set x(v) { entry.offsets ||= [0, 0]; entry.offsets[0] = Number(v) || 0; },
              get y() { return entry.offsets?.[1] || 0; },
              set y(v) { entry.offsets ||= [0, 0]; entry.offsets[1] = Number(v) || 0; },
            } : undefined;
          },
        });
        return {
          _isFlxSprite: true, _extra: extra, animOffsets,
          get x() { return extra.x; }, set x(v) { extra.x = Number(v) || 0; },
          get y() { return extra.y; }, set y(v) { extra.y = Number(v) || 0; },
          setPosition(a = 0, b = 0) { this.x = a; this.y = b; return this; },
          get alpha() { return extra.alpha; }, set alpha(v) { extra.alpha = Math.max(0, Math.min(1, Number(v) || 0)); },
          get order() { return extra.order; }, set order(v) { extra.order = Number(v) || 0; },
          get width() { return (atlas.refWidth || 0) * (sprite.scale || 1); },
          get height() { return (atlas.refHeight || 0) * (sprite.scale || 1); },
          get scale() { return charScaleView; },
          get flipX() { return Boolean(sprite.flipX); }, set flipX(v) { sprite.flipX = Boolean(v); },
          get flipY() { return Boolean(sprite.flipY); }, set flipY(v) { sprite.flipY = Boolean(v); extra.flipY = Boolean(v); },
          get color() { return extra.color; }, set color(v) { extra.color = colorString(v); },
          get blend() { return extra.blend || 'source-over'; }, set blend(v) { extra.blend = v; },
          get curCharacter() { return characterName; }, get isPlayer() { return Boolean(isPlayer); },
          get globalCurFrame() { return sprite.frameIdx || 0; },
          getAnimName() { return sprite.anim || 'idle'; },
          playAnim(name, force = false) { sprite.play(name, force); return this; },
          set_globalCurFrame(frame) { sprite.frameIdx = Math.max(0, Number(frame) | 0); },
          dance(alternate = false) { sprite.dance(alternate); },
          destroy() {
            const i = self.song.extraSprites?.indexOf(extra) ?? -1;
            if (i >= 0) self.song.extraSprites.splice(i, 1);
          },
        };
      };

      let spriteSerial = 0;
      const scriptSpriteAssets = new Map();
      let solidPixel;
      const getScriptSpriteAsset = (path) => {
        const key = String(path).toLowerCase();
        if (!scriptSpriteAssets.has(key)) {
          const assets = self.song.modAssets;
          scriptSpriteAssets.set(key, (async () => {
            const asset = await assets.loadAnimatedSprite(path);
            const img = asset?.img || await assets.loadImage(path);
            const atlas = asset && img ? window.FangFnf.parseSparrowAtlas(asset.xmlText, img) : null;
            return { img, atlas };
          })().catch(error => { console.warn('[Script sprite]', path, error); return null; }));
        }
        return scriptSpriteAssets.get(key);
      };
      function makeScriptSprite(x = 0, y = 0) {
        const tag = `__cnSprite_${++spriteSerial}`;
        const sp = {
          tag, x: Number(x) || 0, y: Number(y) || 0, alpha: 1, visible: true,
          scaleX: 1, scaleY: 1, scrollX: 1, scrollY: 1, order: 0,
          camera: 'game', blendMode: 'source-over', timer: 0, frameIdx: 0,
          animated: false, anims: {}, curAnim: null, img: null,
        };
        const definitions = [];
        let atlas = null;
        let sheetFrames = null;
        const install = () => {
          for (const def of definitions) {
            if (def.frameIndices && sheetFrames) {
              const frames = def.frameIndices.map(index => sheetFrames[index]).filter(Boolean);
              if (frames.length) sp.anims[def.name] = { frames, fps: def.fps || 24, loop: def.loop };
              continue;
            }
            if (!atlas) continue;
            const entry = atlas.animations[def.prefix] || Object.entries(atlas.animations)
              .find(([name]) => name.toLowerCase().startsWith(def.prefix.toLowerCase()))?.[1];
            if (entry?.frames?.length) sp.anims[def.name] = { frames: entry.frames, fps: def.fps || 24, loop: def.loop };
          }
          sp.animated = Object.keys(sp.anims).length > 0;
        };
        const obj = wrapSprite(sp);
        Object.defineProperty(obj, 'graphic', { get() { return sp.img ? { width: sp.img.width, height: sp.img.height, bitmap: sp.img } : null; } });
        obj.loadSprite = (path) => {
          const assets = self.song.modAssets;
          if (!assets) return obj;
          getScriptSpriteAsset(path).then((asset) => {
            if (!asset || sp.destroyed) return;
            sp.img = asset.img;
            atlas = asset.atlas;
            install();
          });
          return obj;
        };
        obj.addAnim = (name, prefix, fps = 24, loop = false) => {
          definitions.push({ name, prefix: String(prefix), fps, loop });
          install();
        };
        obj.addFrameAnim = (name, frames, fps = 24, loop = false) => {
          definitions.push({ name, frameIndices: Array.from(frames || [], value => Number(value) | 0), fps, loop });
          install();
          if (!sp.curAnim) obj.playAnim(name, true);
          return obj;
        };
        obj.playAnim = (name, force = false) => {
          if (force || sp.curAnim !== name) { sp.curAnim = name; sp.frameIdx = 0; sp.timer = 0; }
        };
        obj.setPosition = (a = 0, b = 0) => { obj.x = a; obj.y = b; };
        obj.loadGraphic = (path, animated = false, frameWidth = 0, frameHeight = 0) => {
          const assets = self.song.modAssets;
          if (!assets) return obj;
          const applyGraphic = (asset) => {
            if (!asset || sp.destroyed) return;
            sp.img = asset.img || asset;
            atlas = asset.atlas || null;
            sheetFrames = null;
            if (animated && Number(frameWidth) > 0 && Number(frameHeight) > 0) {
              const cols = Math.floor(sp.img.width / Number(frameWidth));
              const rows = Math.floor(sp.img.height / Number(frameHeight));
              if (cols > 0 && rows > 0) {
                sheetFrames = [];
                for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
                  sheetFrames.push({ x: col * frameWidth, y: row * frameHeight, w: Number(frameWidth), h: Number(frameHeight), frameX: 0, frameY: 0 });
                }
              }
            }
            install();
          };
          const cached = assets.getCachedImage?.(path, 'codename');
          if (cached) applyGraphic(cached);
          else getScriptSpriteAsset(path).then(applyGraphic);
          return obj;
        };
        obj.makeSolid = (width = 1, height = 1, color = 0xffffffff) => {
          if (!solidPixel) {
            solidPixel = document.createElement('canvas');
            solidPixel.width = solidPixel.height = 1;
            const ctx = solidPixel.getContext('2d');
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, 1, 1);
          }
          sp.img = solidPixel;
          sp.scaleX = Number(width) || 1;
          sp.scaleY = Number(height) || 1;
          sp.color = colorString(color);
          sp.alpha = ((Number(color) >>> 24) & 255) / 255;
          sp.animated = false;
          return obj;
        };
        obj.makeGraphic = obj.makeSolid;
        obj.addOffset = () => {};
        obj.centerOffsets = () => {};
        obj.centerOrigin = () => {};
        obj.screenCenter = (axes = 3) => {
          const width = (sp.img?.width || 0) * Math.abs(sp.scaleX);
          const height = (sp.img?.height || 0) * Math.abs(sp.scaleY);
          if (axes & 1) obj.x = (1280 - width) / 2;
          if (axes & 2) obj.y = (720 - height) / 2;
          return obj;
        };
        Object.defineProperty(obj, 'cameras', { set(v) { if (v?.length) obj.camera = v[0]; } });
        obj.velocity = {
          get x() { return sp.velocityX || 0; },
          set x(v) { sp.velocityX = Number(v) || 0; },
          get y() { return sp.velocityY || 0; },
          set y(v) { sp.velocityY = Number(v) || 0; },
          set(a, b) { this.x = a; this.y = b ?? a; },
        };
        Object.defineProperty(obj, 'frames', { set(path) { obj.loadSprite(path); } });
        sp.onFrameChange = [];
        obj.animation = {
          addByPrefix: obj.addAnim, add: obj.addFrameAnim, play: obj.playAnim,
          onFrameChange: { add(fn) { if (typeof fn === 'function') sp.onFrameChange.push(fn); } },
          get curAnim() {
            const a = sp.anims[sp.curAnim];
            return { frameDuration: 1 / (a?.fps || 24), numFrames: a?.frames?.length || 1 };
          },
        };
        obj.destroy = () => { self.luaSprites.delete(tag); sp.visible = false; sp.destroyed = true; sp.onFrameChange.length = 0; };
        return obj;
      }

      let textSerial = 0;
      const makeScriptText = (x = 0, y = 0, _width = 0, value = '', size = 8) => {
        const tx = {
          tag: `__cnText_${++textSerial}`,
          text: String(value ?? ''), x: Number(x) || 0, y: Number(y) || 0,
          size: Math.max(1, Number(size) || 8), alpha: 1, color: '#ffffff', visible: false,
          scaleX: 1, scaleY: 1, borderStyle: 'none', borderColor: INK,
        };
        const obj = { _rawText: tx };
        Object.defineProperties(obj, {
          x: { get: () => tx.x, set: v => { tx.x = Number(v) || 0; } },
          y: { get: () => tx.y, set: v => { tx.y = Number(v) || 0; } },
          text: { get: () => tx.text, set: v => { tx.text = String(v ?? ''); } },
          width: { get: () => tx.text.length * tx.size * 0.62 * Math.abs(tx.scaleX) },
          height: { get: () => tx.size * Math.abs(tx.scaleY) },
          alpha: { get: () => tx.alpha, set: v => { tx.alpha = Math.max(0, Math.min(1, Number(v) || 0)); } },
          visible: { get: () => tx.visible, set: v => { tx.visible = Boolean(v); } },
          color: { get: () => tx.color, set: v => { tx.color = colorString(v); } },
          borderStyle: { get: () => tx.borderStyle, set: v => { tx.borderStyle = v; } },
          borderColor: { get: () => tx.borderColor, set: v => { tx.borderColor = colorString(v); } },
          font: { get: () => tx.font || '', set: v => { tx.font = String(v || ''); } },
          alignment: { get: () => tx.alignment || 'left', set: v => { tx.alignment = String(v || 'left'); } },
          antialiasing: { get: () => tx.antialiasing !== false, set: v => { tx.antialiasing = Boolean(v); } },
        });
        obj.setFormat = (font, textSize, color, alignment = 'left') => {
          if (font != null) tx.font = String(font);
          if (textSize != null) tx.size = Math.max(1, Number(textSize) || tx.size);
          if (color != null) tx.color = colorString(color);
          if (alignment != null) tx.alignment = String(alignment);
          return obj;
        };
        obj.setBorderStyle = (style, color = INK, size = 1) => {
          tx.borderStyle = style || 'none';
          tx.borderColor = colorString(color);
          tx.borderSize = Math.max(0, Number(size) || 0);
          return obj;
        };
        obj.clearFormats = () => { tx.borderStyle = 'none'; tx.borderSize = 0; return obj; };
        obj.updateHitbox = () => obj;
        obj.setPosition = (nx, ny) => { tx.x = Number(nx) || 0; tx.y = Number(ny) || 0; return obj; };
        obj.setText = value => { tx.text = String(value ?? ''); return obj; };
        obj.scale = {
          get x() { return tx.scaleX; }, set x(v) { tx.scaleX = Number(v) || 0; },
          get y() { return tx.scaleY; }, set y(v) { tx.scaleY = Number(v) || 0; },
          set(sx, sy) { this.x = sx; this.y = sy ?? sx; },
        };
        obj.updateHitbox = () => obj;
        obj.screenCenter = (axes = 3) => {
          if (axes & 1) tx.x = (1280 - obj.width) / 2;
          if (axes & 2) tx.y = (720 - obj.height) / 2;
          return obj;
        };
        obj.destroy = () => self.luaTexts.delete(tx.tag);
        return obj;
      };

      const camFollow = {
        get x() { return self._cnFollowPoint?.x ?? self.camWorldX; },
        set x(v) {
          self._cnFollowPoint ||= { x: self.camWorldX, y: self.camWorldY };
          self._cnFollowPoint.x = Number(v) || 0; self._cnFollowWritten = true;
        },
        get y() { return self._cnFollowPoint?.y ?? self.camWorldY; },
        set y(v) {
          self._cnFollowPoint ||= { x: self.camWorldX, y: self.camWorldY };
          self._cnFollowPoint.y = Number(v) || 0; self._cnFollowWritten = true;
        },
        setPosition(x, y) { this.x = x; this.y = y; },
        getCameraPosition() {
          return { x: this.x, y: this.y, put() {} };
        },
      };
      const camGame = {
        bgColor: 0, width: 1280, height: 720, followLerp: 0.04,
        get visible() { return self.cnGameVisible; },
        set visible(v) { self.cnGameVisible = Boolean(v); },
        snapToTarget() {
          if (self.cameraOverrideWorld) {
            self.camWorldX = self.cameraOverrideWorld.x;
            self.camWorldY = self.cameraOverrideWorld.y;
          } else if (self._cnFollowPoint) {
            self.camWorldX = camFollow.x;
            self.camWorldY = camFollow.y;
          }
        },
        focusOn(point) {
          if (point) { self.camWorldX = Number(point.x) || 0; self.camWorldY = Number(point.y) || 0; }
        },
        flash(color = 0xffffffff, duration = 0.5) {
          self.flashColor = '#' + (Number(color) & 0xffffff).toString(16).padStart(6, '0');
          self.flashAlpha = 1;
          self.flashDuration = Math.max(0.01, Number(duration) || 0.5);
        },
        shake(intensity = 0.01) { self.screenShake = Math.max(self.screenShake, Math.abs(Number(intensity) || 0) * 1280); },
        fade(color = 0xff000000, duration = 0.5, fadeIn = false, callback, force = false) {
          const overlay = self.fgOverlay;
          if (overlay._fadeTween && !force) overlay._fadeTween.cancel();
          overlay.color = '#' + (Number(color) & 0xffffff).toString(16).padStart(6, '0');
          overlay.alpha = fadeIn ? 1 : 0;
          overlay._fadeTween = FlxTween.tween(overlay, { alpha: fadeIn ? 0 : 1 }, duration, {
            onComplete(tween) { overlay._fadeTween = null; if (typeof callback === 'function') callback(tween); },
          });
        },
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
        addShader(shader) {
          const compiled = shader?._compiled;
          const shaders = self.webglWorld?.customShaders;
          if (compiled && shaders && !shaders.includes(compiled)) shaders.push(compiled);
        },
        removeShader(shader) {
          const list = self.webglWorld?.customShaders;
          const index = list?.indexOf(shader?._compiled) ?? -1;
          if (index >= 0) list.splice(index, 1);
        },
      };
      const camHUD = {
        _hudCamera: true,
        downscroll: Boolean(self.settings.downscroll),
        addShader() {}, removeShader() {},
        flash: (...args) => camGame.flash(...args),
        fade: (...args) => camGame.fade(...args),
        get visible() { return self.luaHudAlpha > 0; },
        set visible(v) { self.luaHudAlpha = v ? 1 : 0; },
        get alpha() { return self.luaHudAlpha; },
        set alpha(v) { self.luaHudAlpha = Math.max(0, Math.min(1, Number(v) || 0)); },
        get zoom() { return self.luaHudZoom; },
        set zoom(v) { self.luaHudZoom = Number(v) || 1; },
        get angle() { return self.luaHudAngle; },
        set angle(v) { self.luaHudAngle = Number(v) || 0; },
      };
      const ensureCameraMethods = (camera) => {
        if (!camera || (typeof camera !== 'object' && typeof camera !== 'function')) return camera;
        if (typeof camera.addShader !== 'function') camera.addShader = () => {};
        if (typeof camera.removeShader !== 'function') camera.removeShader = () => {};
        return camera;
      };
      const cameraList = [camGame, camHUD];
      const cameraListView = new Proxy(cameraList, {
        get(target, key, receiver) {
          if (key === 'contains') return value => target.includes(value);
          if (key === Symbol.iterator) return function* () {
            for (const camera of target) if (camera && (typeof camera === 'object' || typeof camera === 'function')) {
              ensureCameraMethods(camera);
              yield camera;
            }
          };
          if (typeof key === 'string' && /^\d+$/.test(key)) return ensureCameraMethods(Reflect.get(target, key, receiver));
          return Reflect.get(target, key, receiver);
        },
        set(target, key, value, receiver) {
          if (key === 'length') return Reflect.set(target, key, value, receiver);
          if (typeof key === 'string' && /^\d+$/.test(key)) value = ensureCameraMethods(value);
          return Reflect.set(target, key, value, receiver);
        },
      });

      const makeEase = (name) => String(name || 'linear').toLowerCase();
      const FlxEase = new Proxy({}, { get: (_, p) => makeEase(p) });
      const BlendMode = { ADD: 'lighter', SCREEN: 'screen', MULTIPLY: 'multiply', OVERLAY: 'overlay', NORMAL: 'source-over', DARKEN: 'darken', LIGHTEN: 'lighten' };
      const FlxMath = {
        bound: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
        lerp: (a, b, t) => a + (b - a) * t,
        wrap(value, min, max) {
          const low = Number(min) || 0, high = Number(max) || 0;
          const span = high - low + 1;
          if (span <= 0) return low;
          const offset = (Number(value) - low) % span;
          return low + ((offset + span) % span);
        },
      };
      const FlxSimplex = {
        simplex(x, y) {
          const skew = (x + y) * 0.3660254037844386;
          const i = Math.floor(x + skew), j = Math.floor(y + skew);
          const unskew = (i + j) * 0.21132486540518713;
          const x0 = x - i + unskew, y0 = y - j + unskew;
          const a = x0 > y0 ? 1 : 0, b = 1 - a;
          const gradients = [[1,1],[-1,1],[1,-1],[-1,-1],[1,0],[-1,0],[0,1],[0,-1]];
          const corner = (dx, dy, ix, iy) => {
            const t = 0.5 - dx * dx - dy * dy;
            if (t <= 0) return 0;
            const hash = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263);
            const g = gradients[(hash ^ (hash >>> 13)) & 7];
            return t * t * t * t * (g[0] * dx + g[1] * dy);
          };
          return 70 * (corner(x0, y0, i, j) +
            corner(x0 - a + 0.21132486540518713, y0 - b + 0.21132486540518713, i + a, j + b) +
            corner(x0 - 0.5773502691896257, y0 - 0.5773502691896257, i + 1, j + 1));
        },
      };

      self._cnSounds = new Set();
      const loadScriptSound = (name) => {
        const audio = window.FangAudio;
        audio.ensureContext();
        const ctx = audio.ctx;
        const gain = ctx.createGain();
        gain.connect(audio.sfxGain || audio.masterGain);
        let buffer = null, source = null, volume = 1, requested = false, destroyed = false;
        let fade = null;
        const sound = {
          looped: false, onComplete: null,
          get volume() { return volume; },
          set volume(v) {
            volume = Math.max(0, Math.min(1, Number(v) || 0));
            gain.gain.cancelScheduledValues(ctx.currentTime);
            gain.gain.setValueAtTime(volume, ctx.currentTime);
          },
          play() {
            if (destroyed) return sound;
            requested = true;
            if (!buffer || source) return sound;
            source = ctx.createBufferSource();
            const playing = source;
            playing.buffer = buffer;
            playing.loop = sound.looped;
            playing.connect(gain);
            playing.onended = () => {
              if (source !== playing) return;
              source = null;
              requested = false;
              if (typeof sound.onComplete === 'function') sound.onComplete();
            };
            playing.start();
            if (fade) { const f = fade; fade = null; sound._fade(...f); }
            return sound;
          },
          stop() {
            requested = false;
            if (source) { const old = source; source = null; try { old.stop(); } catch (_) {} }
            return sound;
          },
          _fade(duration, from, to) {
            if (!buffer || !source) { fade = [duration, from, to]; return sound; }
            volume = Math.max(0, Math.min(1, Number(to) || 0));
            gain.gain.cancelScheduledValues(ctx.currentTime);
            gain.gain.setValueAtTime(Math.max(0, Math.min(1, Number(from) || 0)), ctx.currentTime);
            gain.gain.linearRampToValueAtTime(volume, ctx.currentTime + Math.max(0, Number(duration) || 0));
            return sound;
          },
          fadeIn(duration, from = 0, to = 1) { return sound._fade(duration, from, to); },
          fadeOut(duration, to = 0) { return sound._fade(duration, volume, to); },
          destroy() { destroyed = true; sound.stop(); gain.disconnect(); self._cnSounds.delete(sound); },
        };
        self._cnSounds.add(sound);
        Promise.resolve(self.song.modAssets?.loadSound?.(name)).then((loaded) => {
          if (destroyed) return;
          buffer = loaded;
          if (requested && buffer) sound.play();
        }).catch(() => {});
        return sound;
      };

      const hxTweens = [];
      self._hxTweens = hxTweens;
      const FlxTween = {
        ONESHOT: 0, PERSIST: 1, LOOPING: 2, PINGPONG: 4,
        cancelTweensOf(target, field = null) {
          for (const tw of hxTweens) {
            if (tw.target !== target && tw.owner !== target) continue;
            if (field != null && !tw.keys.includes(String(field))) continue;
            tw.cancel();
          }
        },
        tween(target, props, dur, opts) {
          if (!target || !props) return { cancel() {} };
          const keys = Object.keys(props);
          const from = {};
          keys.forEach((k) => { from[k] = Number(target[k]) || 0; });
          const tw = { target, props, from, keys, t: 0, delay: Math.max(0, Number(opts?.startDelay) || 0), dur: Math.max(0.01, Number(dur) || 0.25), ease: opts?.ease, type: opts?.type || 0, onComplete: opts?.onComplete, canceled: false, cancel() { this.canceled = true; } };
          hxTweens.push(tw);
          return tw;
        },
        num(fromVal, toVal, dur, opts, onUpdate) {
          const obj = { v: fromVal };
          const tw = { target: obj, props: { v: toVal }, from: { v: fromVal }, keys: ['v'], t: 0,
            delay: Math.max(0, Number(opts?.startDelay) || 0), dur: Math.max(0.01, Number(dur) || 0.25),
            ease: opts?.ease, type: opts?.type || 0, onUpdate: () => onUpdate && onUpdate(obj.v),
            onComplete: opts?.onComplete, canceled: false, cancel() { this.canceled = true; } };
          hxTweens.push(tw);
          return tw;
        },
        color(target, dur, fromColor, toColor, opts = {}) {
          if (!target) return { cancel() {} };
          const from = luaColor(fromColor ?? target.color);
          const to = luaColor(toColor);
          const fromRgb = [(from >>> 16) & 255, (from >>> 8) & 255, from & 255];
          const toRgb = [(to >>> 16) & 255, (to >>> 8) & 255, to & 255];
          const tw = FlxTween.num(0, 1, dur, opts, (progress) => {
            const rgb = fromRgb.map((channel, i) => Math.round(channel + (toRgb[i] - channel) * progress));
            target.color = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
          });
          tw.owner = target;
          tw.keys = ['color'];
          return tw;
        },
      };

      const modchartManager = {
        addModifier() {},
        set(name, _beat, val, player) {
          const targets = player == null ? [0, 1] : [player === 1 ? 1 : 0];
          const num = Number(val) || 0;
          for (const idx of targets) {
            if (self.modchart[idx] && name in self.modchart[idx]) self.modchart[idx][name] = num;
          }
        },
        ease(name, _beat, len, val, easeFn, player) {
          const targets = player == null ? [0, 1] : [player === 1 ? 1 : 0];
          const bpm = self._tempoPosition?.(self._getEffectiveTimeMs())?.bpm || self.liveBpmOverride || self.song.bpm || 120;
          const dur = Math.max(0.05, (Number(len) || 4) * (60 / bpm));
          const num = Number(val) || 0;
          const opts = easeFn ? { ease: easeFn } : {};
          for (const idx of targets) {
            if (self.modchart[idx] && name in self.modchart[idx]) {
              FlxTween.tween(self.modchart[idx], { [name]: num }, dur, opts);
            }
          }
        },
      };

      const scriptSound = {
        load: loadScriptSound,
        play(name, volume = 1, looped = false) {
          const sound = loadScriptSound(name);
          sound.volume = volume;
          sound.looped = Boolean(looped);
          sound.play();
          return sound;
        },
        music: null,
        muted: false,
      };
      const parseFlxColor = (value) => {
        if (typeof value === 'number') return Number(value) >>> 0;
        const source = String(value ?? '').trim();
        const named = {
          white: 0xffffffff, black: 0xff000000, red: 0xffff0000, green: 0xff008000,
          lime: 0xff00ff00, blue: 0xff0000ff, yellow: 0xffffff00, cyan: 0xff00ffff,
          magenta: 0xffff00ff, transparent: 0x00000000,
        };
        if (named[source.toLowerCase()] != null) return named[source.toLowerCase()];
        const hex = source.replace(/^#|^0x/i, '');
        if (!/^[\da-f]{6}([\da-f]{2})?$/i.test(hex)) return 0xffffffff;
        if (hex.length === 8) return parseInt(hex, 16) >>> 0;
        return (0xff000000 | parseInt(hex, 16)) >>> 0;
      };
      const FlxColor = {
        WHITE: 0xffffffff, BLACK: 0xff000000, RED: 0xffff0000, GREEN: 0xff008000,
        LIME: 0xff00ff00, BLUE: 0xff0000ff, YELLOW: 0xffffff00, CYAN: 0xff00ffff,
        MAGENTA: 0xffff00ff, TRANSPARENT: 0x00000000,
        fromRGB: (r, g, b, a = 255) => ((a << 24) | (r << 16) | (g << 8) | b) >>> 0,
        fromString: parseFlxColor,
        fromInt: parseFlxColor,
        to24Bit: (value) => Number(value) & 0xffffff,
      };
      const FlxInterpolateColor = function (value) {
        const color = parseFlxColor(value);
        this.red = (color >>> 16) & 255;
        this.green = (color >>> 8) & 255;
        this.blue = color & 255;
      };
      const FlxAngle = {
        asRadians: (degrees) => (Number(degrees) || 0) * Math.PI / 180,
        asDegrees: (radians) => (Number(radians) || 0) * 180 / Math.PI,
      };
      const PauseSubState = function PauseSubState() {};
      PauseSubState.script = null;
      const stage = {
        getSprite(name) {
          const wanted = String(name ?? '').toLowerCase();
          for (const [tag, sprite] of self.luaSprites) {
            if (String(tag).toLowerCase() === wanted) return wrapSprite(sprite);
          }
          // HScript expects named stage nodes (including solids) to remain addressable.
          // Some parsed stage layers are not in the Lua sprite registry, so provide a
          // safe mutable placeholder instead of letting postCreate fail on null.
          self._cnStagePlaceholders ||= new Map();
          if (!self._cnStagePlaceholders.has(wanted)) {
            const placeholder = makeDummy();
            placeholder.name = String(name ?? '');
            placeholder.alpha = 0;
            self._cnStagePlaceholders.set(wanted, placeholder);
          }
          return self._cnStagePlaceholders.get(wanted);
        },
        get members() { return [...Array.from(self.luaSprites.values(), wrapSprite), ...Array.from(self._cnStagePlaceholders?.values() || [])]; },
        get sprites() { return this.members; },
      };

      const controls = {};
      for (const [name, lane] of [['LEFT', 0], ['DOWN', 1], ['UP', 2], ['RIGHT', 3]]) {
        Object.defineProperty(controls, name, { enumerable: true, get: () => Boolean(self.laneHeld[lane]) });
        Object.defineProperty(controls, `${name}_P`, { enumerable: true, get: () => Boolean(self.laneHeld[lane]) });
      }
      for (const name of ['ACCEPT', 'BACK', 'PAUSE']) {
        Object.defineProperty(controls, name, { enumerable: true, get: () => Boolean(self._cnPauseControls?.[name]) });
      }
      controls.RESET = false;

      const api = {
        camGame, camHUD, camUI: camHUD, camOther: camHUD, camFollow, camera: camGame,
        controls,
        playerStrums: self.cnPlayerStrums,
        cpuStrums: self.cnCpuStrums,
        bgCam: camGame,
        bf: wrapChar('boyfriend'),
        boyfriend: wrapChar('boyfriend'),
        dad: wrapChar('dad'),
        gf: wrapChar('gf'),
        girlfriend: wrapChar('gf'),
        health: 0.5,
        FlxG: {
          camera: camGame, width: 1280, height: 720, sound: scriptSound,
          save: { data: self.settings, flush() {} },
          switchState(state) {
            if (self.mode === 'playing' && self._songEnding) self._showResults(true);
            return state;
          },
          get state() { return api.game; },
          stage: { context3D: { driverInfo: 'Browser WebGL' } },
          scaleMode: { scale: { x: 1, y: 1 } },
          mouse: { wheel: 0 },
          cameras: { list: cameraListView,
            remove(cam) { const i = this.list.indexOf(cam); if (i >= 0) this.list.splice(i, 1); },
            add(cam) { ensureCameraMethods(cam); if (!this.list.includes(cam)) this.list.push(cam); return cam; },
            insert(cam, i) { ensureCameraMethods(cam); this.list.splice(Math.max(0, i), 0, cam); return cam; } },
          game: { addShader: shader => camGame.addShader(shader), removeShader: shader => camGame.removeShader(shader), stage: { quality: 1 } },
          random: {
            float: (a = 0, b = 1) => a + Math.random() * (b - a),
            int: (a = 0, b = 2147483647) => Math.floor(a + Math.random() * (b - a + 1)),
            bool: (percent = 50) => Math.random() * 100 < percent,
          },
        },
        PlayState: { instance: null, chartingMode: false, difficulty: self.difficulty || 'normal', variation: '',
          opponentMode: false,
          isStoryMode: false, getSongChanges() { return {}; } },
        ModState: function ModState(name, data) { this.name = name; this.data = data; },
        CreditsMain: function CreditsMain() {},
        FunkinSave: {
          getSongHighscore(songName, difficulty = 'normal') {
            try {
              const scores = JSON.parse(localStorage.getItem('fang_funk_scores_v1') || '{}') || {};
              const songKey = self.song?.id || String(songName || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
              const record = scores[`${songKey}::${String(difficulty || 'normal')}`];
              return record && typeof record === 'object' ? { score: 0, ...record } : { score: 0 };
            } catch (_) { return { score: 0 }; }
          },
          setSongHighscore(songName, difficulty = 'normal', variation = '', record = {}) {
            try {
              const storageKey = 'fang_funk_scores_v1';
              const scores = JSON.parse(localStorage.getItem(storageKey) || '{}') || {};
              const songKey = self.song?.id || String(songName || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
              const key = `${songKey}::${String(difficulty || 'normal')}`;
              const current = scores[key];
              const next = { ...(record || {}), score: Number(record?.score) || 0 };
              if (!current || next.score >= (Number(current.score) || 0)) scores[key] = next;
              localStorage.setItem(storageKey, JSON.stringify(scores));
              return scores[key];
            } catch (_) { return null; }
          },
          setWeekHighscore(weekId, difficulty = 'normal', record = {}) {
            try {
              const storageKey = 'fang_funk_week_scores_v1';
              const scores = JSON.parse(localStorage.getItem(storageKey) || '{}') || {};
              const key = `${String(weekId || 'week')}::${String(difficulty || 'normal')}`;
              const next = { ...(record || {}), score: Number(record?.score) || 0 };
              if (!scores[key] || next.score >= (Number(scores[key].score) || 0)) scores[key] = next;
              localStorage.setItem(storageKey, JSON.stringify(scores));
              return scores[key];
            } catch (_) { return null; }
          },
        },
        CoolUtil: {
          bound: (value, min, max) => Math.max(Number(min), Math.min(Number(max), Number(value))),
          quantize: (value, snap = 1) => snap ? Math.round(Number(value) * Number(snap)) / Number(snap) : Number(value),
          lerpColor(a, b, t) {
            t = Math.max(0, Math.min(1, Number(t) || 0));
            let color = 0;
            for (const shift of [0, 8, 16, 24]) {
              const x = (Number(a) >>> shift) & 255, y = (Number(b) >>> shift) & 255;
              color |= Math.round(x + (y - x) * t) << shift;
            }
            return color >>> 0;
          },
          getAtt(node, name) {
            if (!node) return null;
            if (typeof node.getAttribute === 'function') return node.getAttribute(name);
            if (typeof node.get === 'function') return node.get(name);
            return node.attributes?.[name]?.value ?? node.attributes?.[name] ?? node[name] ?? null;
          },
          keyToString: key => String(key ?? '').replace(/^Key/, '').replace(/^Digit/, ''),
          setGraphicSizeFloat(sprite, width, height) { sprite?.setGraphicSize?.(width, height); },
          flxeaseFromString(ease, direction = 'In') {
            const name = String(ease || 'linear').trim();
            if (!name || name.toLowerCase() === 'linear') return 'linear';
            return `${name}${String(direction || 'In').trim()}`;
          },
          fpsLerp: (from, to, ratio = 0.1) => {
            const amount = Math.max(0, Math.min(1, Number(ratio) || 0));
            const frameRatio = 1 - Math.pow(1 - amount, Math.max(0, Number(self._frameDeltaSeconds) || 1 / 60) * 60);
            return Number(from) + (Number(to) - Number(from)) * frameRatio;
          },
          numberArray: (length, start = 0) => Array.from({ length: Math.max(0, Math.trunc(Number(length) || 0)) }, (_, i) => i + (Number(start) || 0)),
          playMenuSong() {},
        },
        startCutscene(prefix, cutscene, onComplete) {
          if (typeof onComplete === 'function') onComplete();
          return { prefix, cutscene, close() {} };
        },
        hits: { sick: self.counts.sick, good: self.counts.good, bad: self.counts.bad, shit: self.counts.shit },
        get accuracyPressedNotes() { return self.counts.sick + self.counts.good + self.counts.bad + self.counts.shit; },
        get validScore() { return true; },
        get accuracy() { return self._calcAccuracy() / 100; },
        inst: { stop() {} }, vocals: { stop() {} }, endingSong: false, canPause: true,
        StageCharPos: function StageCharPos() {},
        stage,
        get curStep() { return Math.max(0, self.lastStepIndex); },
        get curBeat() { return Math.max(0, self.lastBeatIndex); },
        get curSection() { return Math.max(0, Math.floor(self.lastStepIndex / 16)); },
        get curBpm() { return self._tempoPosition(self._getEffectiveTimeMs()).bpm; },
        Options: {
          gameplayShaders: true, downscroll: Boolean(self.settings.downscroll), camZoomOnBeat: true, fpsCounter: false,
          get lowQuality() { return Boolean(self.settings.lowQuality); },
          get flashingLights() { return self.settings.flashingLights !== false; },
        },
        downscroll: Boolean(self.settings.downscroll), introLength: 0, doIconBop: true,
        startedCountdown: true, camHUD2: null, whitebg: null,
        defaultHudZoom: this._cnShared.defaultHudZoom,
        camZoomingInterval: this._cnShared.camZoomingInterval,
        camZoomingStrength: this._cnShared.camZoomingStrength,
        strumLineDadZoom: this._cnShared.strumLineDadZoom,
        strumLineBfZoom: this._cnShared.strumLineBfZoom,
        strumLineGfZoom: this._cnShared.strumLineGfZoom,
        forceInstantCamZoom: this._cnShared.forceInstantCamZoom,
        Flags: {
          IS_PIXEL_STAGE: Boolean(self.song.stageData?.isPixelStage),
          IS_STORY_MODE: false,
          ICON_OFFSET: 26,
        },
        Reflect: {
          getProperty: (obj, key) => obj?.[key],
          setProperty: (obj, key, value) => { if (obj) obj[key] = value; },
          field: (obj, key) => obj?.[key],
          setField: (obj, key, value) => { if (obj) obj[key] = value; },
        },
        FlxRect: function (x = 0, y = 0, width = 0, height = 0) {
          return { x, y, width, height, set(a, b, w, h) { Object.assign(this, { x: a, y: b, width: w, height: h }); },
            put() {}, putWeak() {} };
        },
        Conductor: {
          get songPosition() { return self._getEffectiveTimeMs(); },
          get crochet() { return 60000 / self._tempoPosition(self._getEffectiveTimeMs()).bpm; },
          get stepCrochet() { return 60000 / self._tempoPosition(self._getEffectiveTimeMs()).bpm / 4; },
        },
        FlxTween, FlxEase, BlendMode, FlxMath, FlxSimplex,
        Character: makeCharacter, isAMD: false,
        FlxBasePoint: function (x = 0, y = 0) {
          return { x, y, set(a = 0, b = a) { this.x = a; this.y = b; },
            put(a = 0, b = 0) { this.x = a; this.y = b; } };
        },
        defaultCamZoom: this._cnShared.defaultCamZoom,
        HudCamera: function () { return { ...camHUD, _hudCamera: true, addShader() {}, removeShader() {} }; },
        Bord: { NONE: 'none', SHADOW: 'shadow', OUTLINE: 'outline', OUTLINE_FAST: 'outline_fast' },
        FlxTextBorderStyle: { NONE: 'none', SHADOW: 'shadow', OUTLINE: 'outline', OUTLINE_FAST: 'outline_fast' },
        FlxText: function (x, y, width, text, size) { return makeScriptText(x, y, width, text, size); },
        Sprite: function () {
          return Object.assign(makeDummy(), { graphics: { beginFill() {}, drawRect() {}, endFill() {}, clear() {} } });
        },
        TextField: function () {
          return Object.assign(makeDummy(), { text: '', selectable: false, defaultTextFormat: null,
            setTextFormat() {}, get textWidth() { return String(this.text || '').length * 8; } });
        },
        TextFormat: function (font, size, color) { return { font, size, color }; },
        Main: { instance: { addChild() {}, removeChild() {} } },
        WindowUtils: { winTitle: '' },
        MusicBeatTransition: { script: '' },
        Framerate: { debugMode: 0, instance: { visible: false }, fpsCounter: { fpsNum: { text: '60' } },
          memoryCounter: { memoryText: { text: '' }, memoryPeakText: { text: '' } } },
        FlxAxes: { X: 1, Y: 2, XY: 3 },
        lerp: (a, b, t) => a + (b - a) * t,
        StringTools: { lpad(s, pad, length) { return String(s).padStart(length, pad); } },
        comboGroup: Object.assign(makeDummy(), { forEachAlive(fn) { this.members.filter(x => x?.alive !== false).forEach(fn); }, forEach(fn) { this.members.forEach(fn); } }),
        FlxCamera: function () {
          const cam = makeDummy();
          cam._hudCamera = false;
          cam.bgColor = 0;
          cam.flash = (...args) => camGame.flash(...args);
          cam.fade = (...args) => camGame.fade(...args);
          cam.addShader = shader => camGame.addShader(shader);
          cam.removeShader = shader => camGame.removeShader(shader);
          if (self.webglWorld && self.webglWorld.ready) {
            cam._glCam = self.webglWorld.createCamera(`cam_${self.webglWorld.cameras.size}`);
          }
          return cam;
        },
        FunkinSprite: function (x, y, path) {
          const obj = makeScriptSprite(x, y);
          if (path) obj.loadSprite(path);
          return obj;
        },
        FlxSprite: function (x, y) { return makeScriptSprite(x, y); },
        CustomShader: function (name) {
          if (name === 'saturation') return {
            get sat() { return self.fx.saturation; },
            set sat(v) { if (Number.isFinite(Number(v))) self.fx.saturation = Math.max(0, Number(v)); },
            get contrast() { return self.fx.contrast; },
            set contrast(v) { if (Number.isFinite(Number(v))) self.fx.contrast = Math.max(0.2, Number(v)); },
          };
          if (name === 'bloom') return { get size() { return self.fx.bloom; }, set size(v) { self.fx.bloom = Math.max(0, Math.min(12, Number(v) || 0)); }, brightness: 1, directions: 8, quality: 4 };
          if (name === 'warp') return { get distortion() { return self.fx.warp; }, set distortion(v) { self.fx.warp = Math.max(-3, Math.min(3, Number(v) || 0)); } };
          if (name === 'radial') return { center: [0.5, 0.5], get blur() { return self.fx.radial; }, set blur(v) { self.fx.radial = Math.max(0, Math.min(0.2, Number(v) || 0)); } };
          if (name === 'heatwave') return { get strength() { return self.fx.heatwave; }, set strength(v) { self.fx.heatwave = Math.max(0, Math.min(1.5, Number(v) || 0)); }, speed: 2, even: true, data: { time: { value: [] } } };
          const rawFrag = self.song.fragShaders?.[name];
          if (rawFrag && self.webglWorld && self.webglWorld.ready) {
            const compiled = self.webglWorld.registerCustomShader(rawFrag, name, false);
            if (compiled) {
              return new Proxy({ _compiled: compiled, enabled: true, data: { time: { value: [] } } }, {
                get(t, p) { return p in compiled.values ? compiled.values[p] : t[p]; },
                set(t, p, v) {
                  if (p === 'iTime') compiled.time = Number(v) || 0;
                  else if (p in compiled.values) compiled.values[p] = v;
                  else t[p] = v;
                  return true;
                },
              });
            }
          }
          return { tint: [], threshold: 0, gradientY: 0, gradientHeight: 0, strength: 0, speed: 0, even: true, distortion: 0, center: [0.5, 0.5], blur: 0, data: { time: { value: [] } } };
        },
        Type: { resolveClass: () => modchartManager, createInstance: () => modchartManager },
        FlxTimer: function () {
          return {
            time: 1, loops: 1, elapsed: 0, canceled: false, cb: null,
            start(t, cb, loops = 1) {
              this.time = Math.max(0.05, Number(t) || 1);
              this.cb = cb;
              this.loops = Number(loops);
              this.elapsed = 0;
              this.canceled = false;
              if (!self._hxTimers.includes(this)) self._hxTimers.push(this);
              return this;
            },
            cancel() { this.canceled = true; },
          };
        },
        FlxSpriteGroup: function () {
          const grp = makeDummy();
          grp.add = (o) => {
            if (o && !grp.members.includes(o)) grp.members.push(o);
            if (o?._rawSprite) {
              o.order = grp.order + 0.01;
              o.scrollFactor.set(grp.scrollFactor?.x ?? 1, grp.scrollFactor?.y ?? 1);
              o.alpha = o.alpha ?? 1;
              self.luaSprites.set(o._rawSprite.tag, o._rawSprite);
            } else if (o?._rawText) {
              o._rawText.visible = true;
              self.luaTexts.set(o._rawText.tag, o._rawText);
            }
            return o;
          };
          grp.remove = (o) => {
            const idx = grp.members.indexOf(o);
            if (idx >= 0) grp.members.splice(idx, 1);
            if (o?._rawSprite) self.luaSprites.delete(o._rawSprite.tag);
            if (o?._rawText) self.luaTexts.delete(o._rawText.tag);
            return o;
          };
          grp.forEach = (fn) => {
            for (let i = 0; i < grp.members.length;) {
              const member = grp.members[i];
              fn(member);
              if (grp.members[i] === member) i++;
            }
          };
          return grp;
        },
        snowShader: { BRIGHT: 1, snowMeltRect: [], STARTING_LAYERS: 1, LAYERS: 1, flipY: false, cameraPosition: [0, 0] },
        snowShader2: { BRIGHT: 1, snowMeltRect: [], STARTING_LAYERS: 1, LAYERS: 1, flipY: false, cameraPosition: [0, 0] },
        snowSpeed: 1,
        insert(idx, obj) {
          if (!obj) return obj;
          const targetOrder = Number.isFinite(Number(idx)) ? Number(idx) : 0;
          if (obj._rawSprite) {
            obj._rawSprite.order = targetOrder;
            self.luaSprites.set(obj._rawSprite.tag, obj._rawSprite);
            if (self._cnPauseRuntime) self._cnPauseAddedSprites.push(obj._rawSprite.tag);
          } else if (obj._rawText) {
            obj._rawText.visible = true;
            self.luaTexts.set(obj._rawText.tag, obj._rawText);
            if (self._cnPauseRuntime) self._cnPauseAddedTexts.push(obj._rawText.tag);
          } else if (typeof obj.order === 'number') {
            obj.order = obj._extra ? targetOrder - 0.05 : targetOrder;
          }
          return obj;
        },
        add(obj) { return api.insert(0, obj); },
        remove(obj) {
          if (obj?._rawSprite) self.luaSprites.delete(obj._rawSprite.tag);
          if (obj?._rawText) self.luaTexts.delete(obj._rawText.tag);
          if (obj?._extra) {
            const i = self.song.extraSprites?.indexOf(obj._extra) ?? -1;
            if (i >= 0) self.song.extraSprites.splice(i, 1);
          }
          return obj;
        },
        members: {
          indexOf(obj) {
            if (!obj) return 0;
            if (obj._rawSprite) return obj._rawSprite.order;
            if (obj._extra) return obj._extra.order;
            if (obj === api.gf || obj === api.girlfriend) return self.charProps.gf.order;
            if (obj === api.dad) return self.charProps.dad.order;
            if (obj === api.bf || obj === api.boyfriend) return self.charProps.boyfriend.order;
            return 0;
          },
        },
        importScript() {},
        executeEvent(ev) {
          if (!ev || !ev.name) return;
          const evName = String(ev.name);
          const params = Array.isArray(ev.params) ? ev.params.slice() : [];
          self._executePsychEvent({
            name: 'Codename Custom Event',
            value1: '',
            value2: '',
            codenameEvent: { name: evName, time: Number(ev.time) || 0, params },
          });
          if (evName.toLowerCase() === 'cinematic bars') {
            self._executePsychEvent({
              name: 'Codename FX',
              value1: 'bars',
              value2: JSON.stringify({ value: Number(params[1]) || 0, durSec: 0.35 }),
            });
          }
        },
        strumLines: { members: [] },
        curCameraTarget: 0,
        FlxColor,
        FlxAngle,
        FlxInterpolateColor,
        FlxGradient: {
          createGradientFlxSprite(width = 1, height = 1, colors = []) {
            const w = Math.max(1, Math.trunc(Number(width) || 1));
            const h = Math.max(1, Math.trunc(Number(height) || 1));
            const stops = Array.isArray(colors) && colors.length ? colors : [0xff000000, 0x00000000];
            const canvas = document.createElement('canvas');
            canvas.width = w; canvas.height = h;
            const ctx = canvas.getContext('2d');
            const gradient = ctx.createLinearGradient(0, 0, 0, h);
            stops.forEach((value, i) => {
              const n = Number(value) >>> 0;
              const a = ((n >>> 24) & 255) / 255;
              gradient.addColorStop(stops.length < 2 ? 0 : i / (stops.length - 1), `rgba(${(n >>> 16) & 255},${(n >>> 8) & 255},${n & 255},${a})`);
            });
            ctx.fillStyle = gradient; ctx.fillRect(0, 0, w, h);
            const sprite = api.FlxSprite(0, 0);
            sprite._rawSprite.img = canvas;
            sprite._rawSprite.scaleX = 1;
            sprite._rawSprite.scaleY = 1;
            return sprite;
          },
        },
        PauseSubState,
        Assets: {
          getBitmapData(name) { return self.song.modAssets?.getCachedImage?.(name) ?? null; },
          getText(name) { return self.song.modAssets?.getText?.(name) ?? ''; },
        },
        BitmapData: {
          fromFile(name) { return self.song.modAssets?.getCachedImage?.(name) ?? null; },
          loadFromFile(name) {
            const pending = Promise.resolve(self.song.modAssets?.loadImage?.(name) ?? null);
            return { onComplete(callback) { pending.then(value => { if (typeof callback === 'function') callback(value); }); return this; } };
          },
        },
        healthframe: makeDummy(), healthfill: makeDummy(),
        iconP1: Object.assign(makeDummy(), { width: 150, height: 150, defaultScale: 1, health: 1, iconColor: 0xffffff }),
        iconP2: Object.assign(makeDummy(), { width: 150, height: 150, defaultScale: 1, health: 0, iconColor: 0xffffff }),
        scoreTxt: makeDummy(), missesTxt: makeDummy(), accuracyTxt: makeDummy(),
        healthBar: Object.assign(makeDummy(), { x: 340, y: 650, width: 600, height: 22, percent: 50 }),
        healthBarBG: makeDummy(), songScore: 0, accuracy: 1, misses: 0, combo: 0, maxHealth: 1,
        Math, String, Number, Array, Object,
      };

      api.hudElements = [
        api.healthframe, api.healthfill, api.iconP1, api.iconP2, api.healthBar,
        api.healthBarBG, api.scoreTxt, api.missesTxt, api.accuracyTxt,
      ];
      api.PlayState.daPixelZoom = 6;
      api.PlayState.SONG = { meta: { name: self.song?.title || '' }, song: self.song?.title || '' };
      api.SONG = api.PlayState.SONG;
      api.endCutscene = function endCutscene() {};
      this._cnScriptApi = api;
      api.FlxRect.get = (x = 0, y = 0, w = 0, h = 0) => new api.FlxRect(x, y, w, h);

      Object.defineProperty(api.healthBar, 'percent', { get: () => self.health * 100 });
      this._cnStrumLines = api.strumLines.members;
      const lineCount = Math.max(2, ...Object.values(this.chart?.primaryLines || {}).map(n => n + 1),
        ...(this.song.extraSprites || []).map(e => (e.lineIndex ?? 0) + 1));
      for (let i = 0; i < lineCount; i++) {
        const chars = [];
        for (const [side, line] of Object.entries(this.chart?.primaryLines || {})) {
          if (line === i) chars.push(side === 'player' ? api.boyfriend : side === 'gf' ? api.gf : api.dad);
        }
        for (const extra of this.song.extraSprites || []) {
          if (extra.lineIndex !== i) continue;
          chars.push({
            get x() { return extra.x; },
            set x(v) { extra.x = Number(v) || 0; },
            get y() { return extra.y; },
            set y(v) { extra.y = Number(v) || 0; },
            get alpha() { return extra.alpha ?? 1; },
            set alpha(v) { extra.alpha = Math.max(0, Math.min(1, Number(v) || 0)); },
            get width() { return (extra.sprite?.atlas?.refWidth || 1) * Math.abs(extra.sprite?.scale || 1); },
            get height() { return (extra.sprite?.atlas?.refHeight || 1) * Math.abs(extra.sprite?.scale || 1); },
            get flipX() { return Boolean(extra.sprite?.flipX); },
            set flipX(v) { if (extra.sprite) extra.sprite.flipX = Boolean(v); },
            get flipY() { return Boolean(extra.sprite?.flipY); },
            set flipY(v) { if (extra.sprite) extra.sprite.flipY = Boolean(v); },
            get camera() { return extra.camera || 'game'; },
            set camera(v) { extra.camera = v === camHUD || v?._hudCamera ? 'hud' : 'game'; },
            get blend() { return extra.blend || 'source-over'; },
            set blend(v) { extra.blend = v || 'source-over'; },
            setPosition(x, y) { this.x = x; this.y = y; },
            extraOffset: (() => {
              let x = 0, y = 0;
              return {
                get x() { return x; }, set x(v) { const n = Number(v) || 0; extra.x += n - x; x = n; },
                get y() { return y; }, set y(v) { const n = Number(v) || 0; extra.y += n - y; y = n; },
                set(a, b) { this.x = a; this.y = b ?? a; },
              };
            })(),
            getCameraPosition() {
              const s = extra.sprite, sc = s.scale || 1, cam = s.atlas.cameraPosition || [0, 0];
              return { x: extra.x + s.atlas.refWidth * sc / 2 + cam[0], y: extra.y + s.atlas.refHeight * sc / 2 + cam[1] };
            },
            playAnim: (name, force) => extra.sprite.play(name, force),
          });
        }
        const layout = this._getLayout();
        const side = Object.keys(this.chart?.primaryLines || {}).find(k => this.chart.primaryLines[k] === i);
        const receptors = Array.from({ length: 4 }, (_, lane) => {
          const x = ((side === 'player' ? layout.playerX : layout.oppX) + lane * layout.spacing) * 1280 / this.width;
          const y = layout.receptorY * 720 / this.height;
          return {
            x, y, _initialX: x, _initialY: y, alpha: 1, extra: {},
            scrollFactor: { x: 1, y: 1, set(sx = 1, sy = sx) { this.x = Number(sx) || 0; this.y = Number(sy) || 0; } },
            animation: { curAnim: { paused: false } },
          };
        });
        const lineSide = side || (i === 0 ? 'opp' : 'player');
        if (!chars.length) {
          chars.push(lineSide === 'player' ? api.boyfriend : lineSide === 'gf' ? api.gf : api.dad);
        }
        const hitListeners = new Set();
        const onHit = {
          add(fn) { if (typeof fn === 'function') hitListeners.add(fn); return fn; },
          remove(fn) { hitListeners.delete(fn); },
          dispatch(...args) {
            for (const fn of [...hitListeners]) {
              try { fn(...args); } catch (error) { console.warn('[Codename strum line onHit]', error); }
            }
          },
        };
        api.strumLines.members.push({
          characters: chars, members: receptors, notes: [], strumScale: 1, _side: lineSide,
          // Psych scripts stop vocals through the strum line as well as PlayState.
          // Keep this available on every line even when the browser shares one track.
          vocals: { stop() { api.vocals.stop(); }, play() {} },
          onHit,
          forEach: fn => receptors.forEach(fn),
        });
      }

      api.flixel = { FlxSprite: api.FlxSprite };
      api.Paths = { image: (name) => String(name), getFrames: (name) => String(name), getSparrowAtlas: (name) => String(name), font: (name) => String(name), getFontName: (name) => String(name), sound: (name) => String(name), music: (name) => String(name) };
      api.Std = { string: (value) => String(value), int: (value) => Math.trunc(Number(value) || 0), parseFloat, parseInt };
      api.game = {
        dad: api.dad, boyfriend: api.boyfriend, gf: api.gf, camGame, camHUD,
        members: api.members, insert: api.insert,
        scripts: {
          getByName(name) {
            const wanted = String(name || '').replace(/\\/g, '/').toLowerCase();
            const rt = self.hxRuntimes.find(script => String(script.scriptName || '').replace(/\\/g, '/').toLowerCase() === wanted ||
              String(script.scriptName || '').replace(/\\/g, '/').toLowerCase().endsWith('/' + wanted) ||
              String(script.scriptName || '').replace(/\\/g, '/').toLowerCase().endsWith('/' + wanted.replace(/\.hx$/, '') + '.hx'));
            return rt ? { call: (hook, ...args) => rt.call(hook, ...args), close: () => rt.close?.() } : null;
          },
          getAll() { return self.hxRuntimes.map(rt => ({ name: rt.scriptName, call: (hook, ...args) => rt.call(hook, ...args) })); },
        },
        add(obj) { return api.add(obj); },
        remove(obj) {
          if (obj?._rawSprite) self.luaSprites.delete(obj._rawSprite.tag);
          if (obj?._extra) {
            const i = self.song.extraSprites?.indexOf(obj._extra) ?? -1;
            if (i >= 0) self.song.extraSprites.splice(i, 1);
          }
        },
        camFollow,
      };
      Object.defineProperty(api.game, 'camHUD2', {
        get: () => self._cnShared.camHUD2,
        set: value => { self._cnShared.camHUD2 = value; },
      });
      api.PlayState.instance = api.game;

      // Expose every Codename stage layer sprite directly by its XML name
      self.luaSprites.forEach((sp, tag) => {
        api[tag] = wrapSprite(sp);
      });

      this._cnPublicNames = [...new Set(this.song.hxScripts.flatMap(sc => window.FangHScript.publicNames(sc.code)))];
      for (const sc of this.song.hxScripts) {
        let rt;
        const isCutscene = /(?:^|\/)cutscene\.hx$/i.test(sc.name) && /\bclose\s*\(/.test(sc.code);
        const close = () => {
          if (!rt || rt.closed) return;
          rt.closed = true;
          if (rt.cutscenePending) { self._cnCutscenePending--; rt.cutscenePending = false; }
          for (const camera of api.FlxG.cameras.list) ensureCameraMethods(camera);
          rt.call('destroy');
          if (isCutscene) {
            self.cameraOverrideWorld = null;
            self.cameraOverrideFocus = null;
            self.luaCamZoom = self.song.stageData?.defaultZoom ?? null;
            self.luaHudAlpha = 1;
          }
        };
        rt = window.FangHScript.createRuntime(sc.code, { ...api, close, disableScript: close }, this._cnPublicNames);
        rt.scriptName = sc.name;
        if (!rt.ok) console.warn('[Codename script]', sc.name, rt.error?.message);
        else if (typeof rt.hooks.new === 'function') rt.call('new');
        const initial = rt.state();
        if (initial.introLength !== 0) this._cnShared.introLength = initial.introLength;
        if (initial.doIconBop !== true) this._cnShared.doIconBop = initial.doIconBop;
        if (sc.name.startsWith('note:')) rt.noteType = sc.name.slice(5);
        if (isCutscene && rt.ok && rt.hooks.create) {
          rt.cutscenePending = true;
          this._cnCutscenePending++;
        }
        this.hxRuntimes.push(rt);
        for (const key of Object.keys(rt.exports)) this._cnPublic[key] = rt.exports[key];
        rt.closeOnError = close;
      }
      const stageNodeInfos = this.song.stageData?.codenameNodes || [];
      const characterPosNames = new Set(stageNodeInfos
        .filter(info => ['girlfriend', 'gf', 'dad', 'opponent', 'boyfriend', 'bf'].includes(String(info.tag).toLowerCase()))
        .map(info => String(info.name || info.tag).toLowerCase()));
      for (const info of stageNodeInfos) {
        const tag = String(info.tag || '').toLowerCase();
        const isCharPos = ['girlfriend', 'gf', 'dad', 'opponent', 'boyfriend', 'bf'].includes(tag);
        const sprite = isCharPos ? new api.StageCharPos() : api[String(info.name || '')];
        if (!sprite) continue;
        const attrs = info.attrs || {};
        const node = {
          attributes: attrs,
          getAttribute(name) {
            if (Object.prototype.hasOwnProperty.call(attrs, name)) return attrs[name];
            const key = Object.keys(attrs).find(candidate => candidate.toLowerCase() === String(name).toLowerCase());
            return key == null ? null : attrs[key];
          },
        };
        const stageView = {
          characterPoses: {
            exists(name) { return characterPosNames.has(String(name || '').toLowerCase()); },
          },
        };
        this._hxCallAll('onStageNodeParsed', { sprite, node, name: info.name || info.tag, stage: stageView });
      }
      for (const hook of ['create', 'postCreate']) {
        for (const rt of this.hxRuntimes) {
          if (rt.closed) continue;
          const shared = { ...this._cnShared };
          for (const key of rt.publicKeys) if (Object.prototype.hasOwnProperty.call(this._cnPublic, key)) shared[key] = this._cnPublic[key];
          rt.sync(shared);
          rt.call(hook);
          const state = rt.state();
          for (const key of rt.publicKeys) {
            if (Object.prototype.hasOwnProperty.call(state, key) && state[key] !== shared[key]) this._cnPublic[key] = state[key];
          }
          for (const key of ['camHUD2', 'whitebg', 'introLength', 'doIconBop',
            'defaultCamZoom', 'defaultHudZoom', 'camZoomingInterval', 'camZoomingStrength',
            'strumLineDadZoom', 'strumLineBfZoom', 'strumLineGfZoom', 'forceInstantCamZoom']) {
            const value = state[key];
            if (value != null) this._cnShared[key] = value;
          }
          if (rt.lastError && rt.cutscenePending) rt.closeOnError();
        }
        if (hook === 'create') {
          for (const line of api.strumLines.members) for (let lane = 0; lane < line.members.length; lane++) {
            const base = line.members[lane];
            const strum = makeScriptSprite(base.x, base.y);
            strum._initialX = base._initialX;
            strum._initialY = base._initialY;
            strum.camera = 'hud';
            strum.order = 1000;
            const event = {
              strum,
              get sprite() { return strum; },
              set sprite(value) {
                if (typeof value === 'string') strum.loadGraphic(value);
              },
              strumLine: line,
              strumID: lane,
              player: line._side === 'player' ? 1 : 0,
              cancelled: false,
              cancel() { this.cancelled = true; },
              cancelAnimation() { this.cancelled = true; },
            };
            this._hxCallAll('onStrumCreation', event);
            if (event.cancelled) {
              strum._customStrum = true;
              line.members[lane] = strum;
              api.add(strum);
            }
          }
        }
      }
      for (const note of this.chart?.notes || []) {
        const line = api.strumLines.members[note.lineIndex] ||
          api.strumLines.members[note.side === 'player' ? this.chart.primaryLines?.player : this.chart.primaryLines?.opp];
        if (line) note.strumLine = line;
        note.isSustainNote = Number(note.sustain) > 0;
        if (!Object.prototype.hasOwnProperty.call(note, 'sustainLength')) {
          Object.defineProperty(note, 'sustainLength', {
            configurable: true,
            get() { return Number(this.sustain) || 0; },
            set(value) { this.sustain = Math.max(0, Number(value) || 0); },
          });
        }
        const event = {
          note,
          noteSprite: note.texture || '',
          cancelled: false,
          cancel() { this.cancelled = true; },
          cancelAnimation() { this.cancelled = true; },
        };
        this._hxCallAll('onNoteCreation', event);
        const texture = String(event.noteSprite || '');
        if (texture && texture !== note.texture) {
          note.texture = texture;
          const assets = this.song.modAssets;
          if (assets?.loadNoteAtlas && !this.noteAtlases.has(texture)) {
            this.noteAtlases.set(texture, null);
            assets.loadNoteAtlas(texture).then(atlas => this.noteAtlases.set(texture, atlas || null));
          }
        }
      }
      this._hasCameraMoveHook = this.hxRuntimes.some(rt => !rt.closed && typeof rt.hooks.onCameraMove === 'function');
    }

    _initModLua() {
      if (!window.FangLua || !this.song.modAssets || !Array.isArray(this.song.modAssets.luaScripts)) return;
      const assets = this.song.modAssets;
      const self = this;

      const host = {
        getVar(name) {
          const st = self._getEffectiveTimeMs();
          const bpm = self._tempoPosition(st).bpm;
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
          if (name === 'lowQuality') return Boolean(self.settings.lowQuality);
          if (name === 'flashingLights') return self.settings.flashingLights !== false;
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
            assets.loadImage(imgName).then((img) => {
              if (!img) return;
              sp.img = img;
              if (sp.pendingGraphicSize) applyLuaGraphicSize(sp, ...sp.pendingGraphicSize, true);
            });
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
                frameW: Number(el.getAttribute('frameWidth')) || Number(el.getAttribute('width')) || 0,
                frameH: Number(el.getAttribute('frameHeight')) || Number(el.getAttribute('height')) || 0,
                rotated: el.getAttribute('rotated') === 'true',
              }));
              sp.atlasFrames = subs;
              const pending = sp.pendingAnims.splice(0);
              pending.forEach(spec => registerLuaAnimation(sp, spec));
              if (sp.pendingGraphicSize) applyLuaGraphicSize(sp, ...sp.pendingGraphicSize, true);
            });
          } else if (fn === 'addAnimationByPrefix') {
            const [tag, animName, prefix, fps = 24, loop = false] = args;
            const sp = self.luaSprites.get(String(tag));
            if (sp && sp.animated) registerLuaAnimation(sp, { animName: String(animName), prefix: String(prefix), fps, loop });
          } else if (fn === 'addAnimationByIndices') {
            const [tag, animName, prefix, indices, fps = 24, loop = false] = args;
            const sp = self.luaSprites.get(String(tag));
            const list = Array.isArray(indices) ? indices : String(indices || '').split(',').map(Number);
            if (sp && sp.animated) registerLuaAnimation(sp, { animName: String(animName), prefix: String(prefix), indices: list, fps, loop });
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
            if (sp) applyLuaGraphicSize(sp, w, h);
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
            if (sp) {
              sp.pendingGraphicSize = null;
              sp.pendingScaleAxes = {};
              sp.scaleX = Number(sx) || 0;
              sp.scaleY = Number(sy) || 0;
            }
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
            const num = Number.isFinite(Number(order)) ? Number(order) : 1;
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
            const [tag, target, hex, duration = 0.5, ease = 'linear'] = args;
            const t = String(target);
            const obj = self.charProps[t] || self.luaSprites.get(t);
            if (!obj) return;
            self.tweens.delete(String(tag));
            const from = luaColor(obj.color), to = luaColor(hex);
            const dur = Math.max(0, Number(duration) || 0);
            if (dur <= 0.011) {
              obj.color = to === 0xffffff ? null : colorString(to);
              self._luaCallAll('onTweenCompleted', String(tag));
            } else self.tweens.set(String(tag), { tag: String(tag), target: t, prop: '__color', from, to, t: 0, dur, ease });
          } else if (fn === 'noteTweenAngle') {
            const [tag, noteIdx = 0, val = 0, dur = 0.25, ease = 'linear'] = args;
            const idx = Number(noteIdx);
            if (!Number.isInteger(idx) || idx < 0 || idx > 7) return;
            self._startTween(String(tag), `__noteAngle_${idx}`, 'angle', Number(val), Number(dur), String(ease));
          } else if (fn === 'noteTweenAlpha') {
            const [tag, noteIdx = 0, val = 1, dur = 0.25, ease = 'linear'] = args;
            const idx = Number(noteIdx);
            if (!Number.isInteger(idx) || idx < 0 || idx > 7) return;
            self._startTween(String(tag), `__noteAlpha_${idx}`, 'alpha', Number(val), Number(dur), String(ease));
          } else if (fn === 'noteTweenY') {
            const [tag, noteIdx = 0, val = 0, dur = 0.25, ease = 'linear'] = args;
            const idx = Number(noteIdx);
            if (!Number.isInteger(idx) || idx < 0 || idx > 7) return;
            const base = self._getLayout().receptorY;
            self._startTween(String(tag), `__noteY_${idx}`, 'y', Number(val) - base, Number(dur), String(ease));
          } else if (fn === 'runTimer') {
            const [tag, time = 1, loops = 1] = args;
            const count = Math.max(0, Math.floor(Number(loops) || 0));
            self.luaTimers.set(String(tag), {
              tag: String(tag),
              remaining: Math.max(0.01, Number(time) || 0.01),
              duration: Math.max(0.01, Number(time) || 0.01),
              loops: count,
              loopsLeft: count,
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
            const [name, vol = 1, tag = ''] = args;
            const sTag = tag ? String(tag) : '';
            assets.playSound(String(name), vol == null ? 1 : Number(vol), sTag, sTag ? (finishedTag) => {
              self._luaCallAll('onSoundFinished', finishedTag);
            } : null);
          } else if (fn === 'pauseSound') {
            window.FangAudio.pauseTaggedSfx?.(String(args[0] || ''));
          } else if (fn === 'resumeSound') {
            window.FangAudio.resumeTaggedSfx?.(String(args[0] || ''));
          } else if (fn === 'stopSound') {
            window.FangAudio.stopTaggedSfx?.(String(args[0] || ''));
          } else if (fn === 'soundFadeIn') {
            const [tag, dur = 0.5, fromVal = 0, toVal = 1] = args;
            window.FangAudio.fadeTaggedSfx?.(String(tag || ''), Number(dur), Number(fromVal), Number(toVal));
          } else if (fn === 'soundFadeOut') {
            const [tag, dur = 0.5, toVal = 0] = args;
            window.FangAudio.fadeTaggedSfx?.(String(tag || ''), Number(dur), null, Number(toVal));
          } else if (fn === 'soundFadeCancel') {
            window.FangAudio.cancelTaggedSfxFade?.(String(args[0] || ''));
          } else if (fn === 'luaSoundExists') {
            return Boolean(window.FangAudio.hasTaggedSfx?.(String(args[0] || '')));
          } else if (fn === 'getSoundVolume') {
            return window.FangAudio.getTaggedSfxVolume?.(String(args[0] || '')) ?? 0;
          } else if (fn === 'getSoundTime') {
            return window.FangAudio.getTaggedSfxTime?.(String(args[0] || '')) ?? 0;
          } else if (fn === 'keyboardJustPressed') {
            return self.justPressedKeys.has(String(args[0] || '').toUpperCase());
          } else if (fn === 'keyboardPressed') {
            return self.pressedKeys.has(String(args[0] || '').toUpperCase());
          } else if (fn === 'keyboardReleased') {
            return self.justReleasedKeys.has(String(args[0] || '').toUpperCase());
          } else if (fn === 'precacheSound') {
            const name = String(args[0] || '').trim();
            if (name) Promise.resolve(assets.loadSound?.(name)).catch(() => {});
          } else if (fn === 'precacheImage') {
            const name = String(args[0] || '').trim();
            if (name) Promise.resolve(assets.loadImage?.(name)).catch(() => {});
          } else if (fn === 'setPropertyFromClass') {
            const [className, property, value] = args;
            if (String(className || '').toLowerCase() !== 'gameoversubstate') return;
            const key = String(property || '').toLowerCase();
            if (key === 'charactername') self.gameOverSettings.characterName = value == null ? null : String(value);
            else if (key === 'deathsoundname') self.gameOverSettings.deathSoundName = value == null ? null : String(value);
          } else if (fn) {
            self.modDebugUnknownApis.add(String(fn));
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
      if (prop === 'camFollow.x' || prop === 'camFollow.y') {
        const pos = this.cameraOverrideWorld || { x: this.camWorldX, y: this.camWorldY };
        pos[prop.endsWith('.x') ? 'x' : 'y'] = Number(val) || 0;
        this.cameraOverrideWorld = pos;
        return;
      }
      if (prop === 'isCameraOnForcedPos') {
        if (!val) { this.cameraOverrideWorld = null; this.cameraOverrideFocus = null; }
        return;
      }
      const scaleProp = prop.match(/^([^.]+)\.scale\.(x|y)$/);
      if (scaleProp) {
        const sp = this.luaSprites.get(scaleProp[1]);
        if (sp) {
          const axis = scaleProp[2] === 'x' ? 'scaleX' : 'scaleY';
          sp[axis] = Number(val) || 0;
          if (sp.pendingGraphicSize) (sp.pendingScaleAxes ||= {})[axis] = sp[axis];
        }
        return;
      }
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
      if (prop === 'camFollow.x') return this.cameraOverrideWorld?.x ?? this.camWorldX;
      if (prop === 'camFollow.y') return this.cameraOverrideWorld?.y ?? this.camWorldY;
      if (prop === 'isCameraOnForcedPos') return Boolean(this.cameraOverrideWorld);
      const scaleProp = prop.match(/^([^.]+)\.scale\.(x|y)$/);
      if (scaleProp) {
        const sp = this.luaSprites.get(scaleProp[1]);
        return sp ? sp[scaleProp[2] === 'x' ? 'scaleX' : 'scaleY'] : undefined;
      }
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
      return this.luaTexts.get(obj)?.[field] ?? this.luaSprites.get(obj)?.[field];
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
      if (target.startsWith('__noteAngle_')) {
        const idx = Number(target.slice(12));
        const from = this.noteAngleOffsets[idx] || 0;
        if (dur <= 0.011) {
          this.noteAngleOffsets[idx] = toVal;
          this._luaCallAll('onTweenCompleted', tag);
          return;
        }
        this.tweens.set(tag, { tag, target, prop, from, to: toVal, t: 0, dur: Math.max(0.01, dur), ease });
        return;
      }
      if (target.startsWith('__noteAlpha_')) {
        const idx = Number(target.slice(12));
        const from = this.noteAlphaOverrides[idx] ?? 1;
        if (dur <= 0.011) {
          this.noteAlphaOverrides[idx] = Math.max(0, Math.min(1, toVal));
          this._luaCallAll('onTweenCompleted', tag);
          return;
        }
        this.tweens.set(tag, { tag, target, prop, from, to: toVal, t: 0, dur: Math.max(0.01, dur), ease });
        return;
      }
      if (target.startsWith('__noteY_')) {
        const idx = Number(target.slice(8));
        const from = this.noteYOffsets[idx] || 0;
        if (dur <= 0.011) {
          this.noteYOffsets[idx] = toVal;
          this._luaCallAll('onTweenCompleted', tag);
          return;
        }
        this.tweens.set(tag, { tag, target, prop, from, to: toVal, t: 0, dur: Math.max(0.01, dur), ease });
        return;
      }
      if (prop === 'angle') {
        if (target === 'camHUD') {
          const from = this.luaHudAngle || 0;
          if (dur <= 0.011) {
            this.luaHudAngle = toVal;
            this._luaCallAll('onTweenCompleted', tag);
            return;
          }
          this.tweens.set(tag, { tag, target: 'camHUD', prop, from, to: toVal, t: 0, dur: Math.max(0.01, dur), ease });
          return;
        }
        const from = this.luaCamAngle || 0;
        if (dur <= 0.011) {
          this.luaCamAngle = toVal;
          this._luaCallAll('onTweenCompleted', tag);
          return;
        }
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
      for (const [tag, tm] of Array.from(this.luaTimers.entries())) {
        tm.remaining -= dt;
        let fired = 0;
        while (tm.remaining <= 0 && this.luaTimers.get(tag) === tm && fired++ < 1000) {
          if (tm.loops > 0) tm.loopsLeft--;
          if (tm.loops > 0 && tm.loopsLeft <= 0) this.luaTimers.delete(tag);
          else tm.remaining += tm.duration;
          this._luaCallAll('onTimerCompleted', tag, tm.loops, tm.loopsLeft);
        }
      }
    }

    _updateTweens(dt) {
      for (const [tag, tw] of this.tweens.entries()) {
        tw.t += dt;
        const p = Math.min(1, tw.t / tw.dur);
        let e = p;
        const es = String(tw.ease || '').toLowerCase();
        const bounceOut = (x) => {
          const n1 = 7.5625, d1 = 2.75;
          if (x < 1 / d1) return n1 * x * x;
          if (x < 2 / d1) { x -= 1.5 / d1; return n1 * x * x + 0.75; }
          if (x < 2.5 / d1) { x -= 2.25 / d1; return n1 * x * x + 0.9375; }
          x -= 2.625 / d1; return n1 * x * x + 0.984375;
        };
        const c1 = 1.70158, c2 = c1 * 1.525, c3 = c1 + 1;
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
        else if (es === 'expoin') e = p === 0 ? 0 : Math.pow(2, 10 * p - 10);
        else if (es === 'expoout') e = p === 1 ? 1 : 1 - Math.pow(2, -10 * p);
        else if (es === 'expoinout') e = p === 0 ? 0 : p === 1 ? 1 : p < 0.5 ? Math.pow(2, 20 * p - 10) / 2 : (2 - Math.pow(2, -20 * p + 10)) / 2;
        else if (es === 'circin') e = 1 - Math.sqrt(Math.max(0, 1 - p * p));
        else if (es === 'circout') e = Math.sqrt(Math.max(0, 1 - Math.pow(p - 1, 2)));
        else if (es === 'circinout') e = p < 0.5 ? (1 - Math.sqrt(Math.max(0, 1 - Math.pow(2 * p, 2)))) / 2 : (Math.sqrt(Math.max(0, 1 - Math.pow(-2 * p + 2, 2))) + 1) / 2;
        else if (es === 'backin') e = c3 * p * p * p - c1 * p * p;
        else if (es === 'backout') e = 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
        else if (es === 'backinout') e = p < 0.5 ? (Math.pow(2 * p, 2) * ((c2 + 1) * 2 * p - c2)) / 2 : (Math.pow(2 * p - 2, 2) * ((c2 + 1) * (p * 2 - 2) + c2) + 2) / 2;
        else if (es === 'bouncein') e = 1 - bounceOut(1 - p);
        else if (es === 'bounceout') e = bounceOut(p);
        else if (es === 'bounceinout') e = p < 0.5 ? (1 - bounceOut(1 - 2 * p)) / 2 : (1 + bounceOut(2 * p - 1)) / 2;
        else if (es === 'elasticin') e = p === 0 ? 0 : p === 1 ? 1 : -Math.pow(2, 10 * p - 10) * Math.sin((p * 10 - 10.75) * ((2 * Math.PI) / 3));
        else if (es === 'elasticout') e = p === 0 ? 0 : p === 1 ? 1 : Math.pow(2, -10 * p) * Math.sin((p * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
        else if (es === 'elasticinout') e = p === 0 ? 0 : p === 1 ? 1 : p < 0.5 ? -(Math.pow(2, 20 * p - 10) * Math.sin((20 * p - 11.125) * ((2 * Math.PI) / 4.5))) / 2 : (Math.pow(2, -20 * p + 10) * Math.sin((20 * p - 11.125) * ((2 * Math.PI) / 4.5))) / 2 + 1;
        else if (es === 'smoothstepin') e = 2 * p * p * (1.5 - p);
        else if (es === 'smoothstepout') { const q = 1 - p; e = 1 - 2 * q * q * (1.5 - q); }
        else if (es === 'smoothstepinout') e = p * p * (3 - 2 * p);
        const cur = tw.from + (tw.to - tw.from) * e;
        if (tw.prop === '__color') {
          const obj = this.charProps[tw.target] || this.luaSprites.get(tw.target);
          if (obj) {
            let rgb = 0;
            for (const shift of [16, 8, 0]) {
              const a = (tw.from >> shift) & 255, b = (tw.to >> shift) & 255;
              rgb |= Math.round(a + (b - a) * e) << shift;
            }
            obj.color = rgb === 0xffffff ? null : colorString(rgb);
          }
        } else if (tw.prop === 'zoom') {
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
        else if (tw.target === '__scrollSpeed') this.dynamicScrollSpeed = cur;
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
      let name = String(ev.name || '').toLowerCase();
      let v1 = String(ev.value1 ?? '').trim();
      let v2 = String(ev.value2 ?? '').trim();
      if (name === 'codename custom event' && ev.codenameEvent) {
        const source = ev.codenameEvent;
        const eventName = String(source.name || '').toLowerCase();
        const params = Array.isArray(source.params) ? source.params : [];
        if (eventName === 'camera bop') {
          name = 'camera bop'; v1 = String(params[0] ?? 0.85);
        } else if (eventName === 'camera modulo change' || eventName === 'camera bump modulo') {
          name = 'camera modulo change';
          v1 = String(params[0] ?? 2); v2 = String(params[1] ?? 0.85);
        } else if (eventName === 'camera position') {
          name = 'camera follow pos'; v1 = String(params[0] ?? ''); v2 = String(params[1] ?? '');
        } else if (eventName === 'play animation') {
          const line = this._cnStrumLines?.[Number(params[0])];
          const side = line?._side === 'player' ? 'bf' : line?._side === 'gf' ? 'gf' : 'dad';
          name = 'play animation'; v1 = String(params[1] ?? ''); v2 = side;
        } else if (eventName === 'time signature change') {
          name = 'time signature change'; v1 = String(params[0] ?? 4); v2 = String(params[1] ?? 4);
        }
      }

      if (ev.codenameEvent) {
        const event = {
          event: { ...ev.codenameEvent, params: ev.codenameEvent.params.slice() },
          cancelled: false,
          cancel() { this.cancelled = true; },
        };
        this._hxCallAll('onEvent', event);
        if (event.cancelled) return;
      } else {
        const event = {
          event: { name: String(ev.name || ''), params: [ev.value1 ?? '', ev.value2 ?? ''] },
          cancelled: false,
          cancel() { this.cancelled = true; },
        };
        this._hxCallAll('onEvent', event);
        if (event.cancelled) return;
      }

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

      if (name === 'set property') {
        let value = v2;
        if (v2.toLowerCase() === 'true') value = true;
        else if (v2.toLowerCase() === 'false') value = false;
        else if (v2 !== '' && Number.isFinite(Number(v2))) value = Number(v2);
        this._setLuaProp(v1, value);
        return;
      }

      if (name === 'camera bop') {
        this.beatPulse = Math.max(0, Math.min(3, Number(v1) || 0));
        return;
      }
      if (name === 'camera modulo change') {
        this.camZoomModulo = Math.max(1, Math.trunc(Number(v1) || 1));
        this.camZoomStrength = Math.max(0, Number(v2) || 0);
        return;
      }
      if (name === 'time signature change') {
        this.timeSignature = { numerator: Math.max(1, Math.trunc(Number(v1) || 4)), denominator: Math.max(1, Math.trunc(Number(v2) || 4)) };
        return;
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
        this.cameraOverrideWorld = null;
        this.cameraOverrideFocus = null;
        const target = parseInt(v1, 10);
        this.cnCam.target = Number.isFinite(target) ? target : 0;
        let opts = {};
        try { opts = JSON.parse(v2 || '{}'); } catch (_) {}
        this.cnCam.offsetX = Number(opts.offsetX) || 0;
        this.cnCam.offsetY = Number(opts.offsetY) || 0;
        const offset = Number(opts.zoomOffset) || 0;
        this.cnCam.movement = null;
        if (opts.snap) {
          this.cnCam.movement = { x: this.camWorldX, y: this.camWorldY, elapsed: 0, duration: 0.000001, ease: 'linear' };
        } else if (opts.ease && String(opts.ease).toUpperCase() !== 'CLASSIC') {
          const bpm = this._tempoPosition(this._getEffectiveTimeMs()).bpm || this.song.bpm || 120;
          this.cnCam.movement = {
            x: this.camWorldX, y: this.camWorldY, elapsed: 0,
            duration: Math.max(0.001, (Number(opts.steps) || 4) * 60 / bpm / 4),
            ease: String(opts.ease) + String(opts.dir || ''),
          };
        }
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
        const hud = parseFloat(v2);
        const baseZoom = this.luaCamZoom ?? this.song.stageData?.defaultZoom ?? 1;
        this.camZoomBoost += (Number.isFinite(z) ? z : 0.015) / Math.max(0.05, baseZoom);
        this.hudZoomBoost += Number.isFinite(hud) ? hud : 0.03;
      } else if (name === 'screen shake') {
        // format: "duration, intensity"
        const parts = v1.split(',');
        const intensity = parseFloat(parts[1]) || 0.02;
        this.screenShake = Math.max(this.screenShake, Math.min(24, intensity * 420));
      } else if (name === 'camera flash' || name === 'flash') {
        if (ev.codenameEvent && !ev.codenameEvent.params[0] && this.flashAlpha > 0) return;
        this.flashColor = v2 && v2.startsWith('#') ? v2 : '#ffffff';
        this.flashAlpha = 0.85;
        this.flashDuration = ev.codenameEvent ? Math.max(0.01, parseFloat(v1) || 0.5) : 1 / 1.8;
      } else if (name === 'set gf speed') {
        const spd = parseInt(v1, 10);
        if (spd >= 1 && spd <= 8) this.gfSpeed = spd;
      } else if (name === 'change bpm') {
        const bpm = parseFloat(v1);
        if (bpm >= 40 && bpm <= 300) {
          if (ev.codenameEvent?.name !== 'BPM Change') {
            const time = Number.isFinite(ev.time) ? ev.time : this._getEffectiveTimeMs();
            this.tempoOverrideAnchor = { time, step: this._tempoPosition(time).step };
          }
          this.liveBpmOverride = bpm;
        }
      } else if (name === 'change scroll speed') {
        const mul = parseFloat(v1);
        if (mul > 0) {
          const target = this.settings.scrollSpeed * mul;
          const duration = Math.max(0, parseFloat(v2) || 0);
          this.tweens.delete('ev_scrollSpeed');
          if (duration <= 0.011) this.dynamicScrollSpeed = target;
          else this.tweens.set('ev_scrollSpeed', {
            tag: 'ev_scrollSpeed', target: '__scrollSpeed', prop: 'speed',
            from: this.dynamicScrollSpeed ?? this.settings.scrollSpeed, to: target,
            t: 0, dur: duration, ease: 'linear',
          });
        }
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

      if (this.cnGameVisible === false) {
        this.webglWorld?.hide();
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, w, h);
      } else if (useWorldMode) {
        // Exact PsychEngine 1280x720 world camera space
        const baseScale = Math.max(w / 1280, h / 720);
        const sharedZoom = this._cnShared?.defaultCamZoom;
        const activeZoom = this.luaCamZoom !== null ? this.luaCamZoom
          : (Number.isFinite(sharedZoom) ? sharedZoom : (sd.defaultZoom || 0.9));
        const worldZoom = activeZoom * baseScale * (1 + this.beatPulse * 0.02 + this.camZoomBoost);

        // Build unified z-ordered render queue (Lua sprites + GF + Dad + BF)
        let hasLuaBg = false;
        const drawList = [];
        this.luaSprites.forEach((sp) => {
          if (!sp.visible || !sp.img || sp.alpha <= 0.01 || sp.camera === 'hud') return;
          hasLuaBg = true;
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
        if (Array.isArray(this.song.extraSprites)) {
          for (const ex of this.song.extraSprites) {
            if (ex.sprite && ex.alpha > 0.01) {
              drawList.push({ order: ex.order, type: 'extra', ex });
            }
          }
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
          glW.frameTime = timeSec;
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
              const shader = sp.shader?.enabled !== false ? sp.shader?._compiled : null;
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
              if (sp.angle) {
                m = WGL.matTranslate(m, px, py);
                m = WGL.matRotate(m, sp.angle * Math.PI / 180);
                m = WGL.matTranslate(m, -px, -py);
              }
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
                  glW.drawSubImageMatrix(sp.img, f.x, f.y, f.w, f.h, -dw * 0.5, -dh * 0.5, dw, dh, rm, sp.alpha, sp.color, sp.blendMode, false, false, shader);
                } else {
                  glW.drawSubImageMatrix(sp.img, f.x, f.y, f.w, f.h, px + fxOff, py + fyOff, dw, dh, m, sp.alpha, sp.color, sp.blendMode, false, false, shader);
                }
              } else if (!sp.animated) {
                const dw = sp.img.width * sp.scaleX;
                const dh = sp.img.height * sp.scaleY;
                const dx = sp.centerOrigin ? px + (sp.img.width - dw) * 0.5 : px;
                const dy = sp.centerOrigin ? py + (sp.img.height - dh) * 0.5 : py;
                const hasSkew = (sp.skewX && Math.abs(sp.skewX) > 0.05) || (sp.skewY && Math.abs(sp.skewY) > 0.05);
                if (hasSkew) {
                  const ox = sp.originX ?? (dw * 0.5);
                  const oy = sp.originY ?? (dh * 0.5);
                  let sm = WGL.matTranslate(m, dx + ox, dy + oy);
                  if (sp.skewX && Math.abs(sp.skewX) > 0.05) sm = WGL.matSkewX(sm, sp.skewX);
                  if (sp.skewY && Math.abs(sp.skewY) > 0.05) sm = WGL.matSkewY(sm, sp.skewY);
                  glW.drawSubImageMatrix(sp.img, 0, 0, sp.img.width, sp.img.height, -ox, -oy, dw, dh, sm, sp.alpha, sp.color, sp.blendMode, false, false, shader);
                } else {
                  glW.drawSubImageMatrix(sp.img, 0, 0, sp.img.width, sp.img.height, dx, dy, dw, dh, m, sp.alpha, sp.color, sp.blendMode, false, false, shader);
                }
              }
            } else {
              const isExtra = item.type === 'extra';
              const isBf = isExtra ? item.ex.side === 'player' : item.type === 'bf';
              const isGf = isExtra ? item.ex.side === 'gf' : item.type === 'gf';
              const sprite = isExtra ? item.ex.sprite : (isBf ? this.song.playerSprite : isGf ? this.song.gfSprite : this.song.oppSprite);
              const cp = isExtra ? item.ex : (isBf ? this.charProps.boyfriend : isGf ? this.charProps.gf : this.charProps.dad);
              const charShader = sprite?._modShader?.enabled !== false ? sprite?._modShader?._compiled : null;
              // Full GPU WebGL FlxAnimate limb compositing!
              if (sprite?.atlas?.isFlxAnimate && typeof sprite.atlas.getFramePieces === 'function') {
                const pieces = sprite.atlas.getFramePieces(sprite.anim, sprite.frameIdx);
                if (!pieces.length) continue;
                const entry = sprite.atlas.animations[sprite.anim] || sprite.atlas.animations.idle;
                const [animOx, animOy] = entry?.offsets || [0, 0];
                const sc = sprite.scale || 1.0;
                const doFlip = sd.isCodenameStage ? sprite.flipX : (isBf ? !sprite.flipX : sprite.flipX);
                const cx = cp.x + (sprite.atlas.refWidth * sc) * 0.5;
                let cm = camMat;
                if (doFlip) {
                  cm = WGL.matTranslate(cm, cx, 0);
                  cm = WGL.matScale(cm, -1, 1);
                  cm = WGL.matTranslate(cm, -cx, 0);
                }
                if (sprite.flipY) {
                  const cy = cp.y + (sprite.atlas.refHeight * sc) * 0.5;
                  cm = WGL.matTranslate(cm, 0, cy);
                  cm = WGL.matScale(cm, 1, -1);
                  cm = WGL.matTranslate(cm, 0, -cy);
                }
                cm = WGL.matTranslate(cm, cp.x - animOx * (doFlip ? -1 : 1), cp.y - animOy);
                cm = WGL.matScale(cm, sc, sc);
                for (const p of pieces) {
                  const s = p.sprite;
                  const pm = WGL.matMul(cm, p.mat);
                  glW.drawSubImageMatrix(sprite.atlas.img, s.x, s.y, s.w, s.h, 0, 0, s.w, s.h, pm, cp.alpha, cp.color, 'source-over', s.rotated, Boolean(sprite.atlas.noAntialiasing), charShader);
                }
                continue;
              }
              const spec = sprite?.getWorldDrawSpec?.(cp.x, cp.y, isBf);
              if (!spec) continue;
              let cm = camMat;
              if (spec.doFlip) {
                cm = WGL.matTranslate(cm, spec.cx, 0);
                cm = WGL.matScale(cm, -1, 1);
                cm = WGL.matTranslate(cm, -spec.cx, 0);
              }
              if (spec.doFlipY) {
                cm = WGL.matTranslate(cm, 0, spec.cy);
                cm = WGL.matScale(cm, 1, -1);
                cm = WGL.matTranslate(cm, 0, -spec.cy);
              }
              if (spec.f.rotated) {
                let rm = WGL.matTranslate(cm, spec.dx + spec.dh * 0.5, spec.dy + spec.dw * 0.5);
                rm = WGL.matRotate(rm, -Math.PI / 2);
                glW.drawSubImageMatrix(spec.img, spec.f.x, spec.f.y, spec.f.w, spec.f.h, -spec.dw * 0.5, -spec.dh * 0.5, spec.dw, spec.dh, rm, cp.alpha, cp.color, 'source-over', false, spec.nearest, charShader);
              } else {
                glW.drawSubImageMatrix(spec.img, spec.f.x, spec.f.y, spec.f.w, spec.f.h, spec.dx, spec.dy, spec.dw, spec.dh, cm, cp.alpha, cp.color, 'source-over', false, spec.nearest, charShader);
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
              if (sp.angle) {
                ctx.translate(px, py);
                ctx.rotate(sp.angle * Math.PI / 180);
                ctx.translate(-px, -py);
              }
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
            } else if (item.type === 'extra') {
              ctx.save();
              ctx.globalAlpha = item.ex.alpha;
              item.ex.sprite.drawWorld(ctx, item.ex.x, item.ex.y, item.ex.side === 'player', item.ex.color, this._drawTintedImage.bind(this));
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

      if ((this.mode === 'playing' || this.mode === 'countdown' || this.mode === 'paused') && !this._cnCutscenePending) {
        ctx.save();
        ctx.globalAlpha = this.luaHudAlpha ?? 1.0;
        const hz = (this.luaHudZoom ?? 1.0) + (this.hudZoomBoost || 0);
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
            const drawRaw = (color = sp.color) => {
              let frame = null;
              if (sp.animated && sp.anims && sp.curAnim && sp.anims[sp.curAnim]) {
                const anim = sp.anims[sp.curAnim];
                frame = anim.frames[Math.min(anim.frames.length - 1, sp.frameIdx)];
              }
              if (!frame && sp.animated) return;
              const source = frame || { x: 0, y: 0, w: sp.img.width, h: sp.img.height };
              const dw = source.w * sp.scaleX;
              const dh = source.h * sp.scaleY;
              const dx = sp.centerOrigin ? sp.x + (source.w - dw) * 0.5 : sp.x;
              const dy = sp.centerOrigin ? sp.y + (source.h - dh) * 0.5 : sp.y;
              const clip = sp.clipRect;
              ctx.save();
              if (clip) {
                ctx.beginPath();
                ctx.rect((sp.x + (Number(clip.x) || 0)) * sx, (sp.y + (Number(clip.y) || 0)) * sy,
                  Math.max(0, Number(clip.width) || 0) * Math.abs(sp.scaleX) * sx,
                  Math.max(0, Number(clip.height) || 0) * Math.abs(sp.scaleY) * sy);
                ctx.clip();
              }
              this._drawTintedImage(ctx, sp.img, source.x, source.y, source.w, source.h,
                dx * sx, dy * sy, dw * sx, dh * sy, color);
              ctx.restore();
            };
            if (typeof sp.onDraw === 'function') {
              sp._drawCurrent = () => drawRaw(sp.color);
              try { sp.onDraw(); } catch (error) { console.warn('[HScript sprite draw]', error); }
              finally { sp._drawCurrent = null; }
            } else {
              drawRaw();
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
            ctx.font = `700 ${Math.round(tx.size * (tx.scaleY || 1) * sy)}px "Chakra Petch", sans-serif`;
            ctx.lineWidth = tx.borderStyle && tx.borderStyle !== 'none' ? Math.max(2, 4 * (tx.scaleY || 1) * sy) : 0;
            ctx.strokeStyle = tx.borderColor || INK;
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

      if (this.mode === 'countdown' && !this._cnCutscenePending && !this._cnHideCountdown) {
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
        ctx.save(); ctx.globalAlpha = this.fgOverlay.alpha; ctx.fillStyle = this.fgOverlay.color || '#000'; ctx.fillRect(0, 0, w, h); ctx.restore();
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

      if (this.mode === 'gameover') {
        ctx.save();
        ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
        ctx.fillRect(0, 0, w, h);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `900 ${Math.max(42, Math.min(92, w * 0.095))}px "Chakra Petch", sans-serif`;
        ctx.lineWidth = Math.max(3, w * 0.006);
        ctx.strokeStyle = '#190b20';
        ctx.fillStyle = '#ff4f72';
        ctx.strokeText('GAME OVER', w * 0.5, h * 0.28);
        ctx.fillText('GAME OVER', w * 0.5, h * 0.28);
        ctx.restore();
      }

      ctx.restore();

      // Run real GPU WebGL GLSL shader pass (bloom, warp, radial blur, heatwave, saturation, contrast)
      if (useWebGL) {
        this.webglFx.render(this.fx, timeSec);
      }

      if (this.debugOverlayVisible) {
        this._drawDebugOverlay(ctx, timeSec);
      }
    }

    toggleDebugOverlay() {
      this.debugOverlayVisible = !this.debugOverlayVisible;
      return this.debugOverlayVisible;
    }

    getModDebugReport() {
      const st = this._getEffectiveTimeMs?.() ?? 0;
      const bpm = this._tempoPosition?.(st)?.bpm ?? (this.song?.bpm || 0);
      const hxErrors = (this.hxRuntimes || []).filter((r) => r && r.lastError).map((r) => ({ name: r.name || 'script.hx', error: String(r.lastError) }));
      return {
        timestamp: new Date().toISOString(),
        song: {
          id: this.song?.id || null,
          title: this.song?.title || null,
          difficulty: this.difficulty || null,
          bpm,
          mode: this.mode,
          timeMs: Math.round(st),
          curBeat: Math.max(0, this.lastBeatIndex),
          curStep: Math.max(0, this.lastStepIndex),
        },
        renderer: this.webglFx?.ready ? 'WebGL+2D' : 'Canvas2D',
        camera: {
          zoom: Number((this.luaCamZoom ?? (this.song?.stageData?.defaultZoom || 1)).toFixed(3)),
          angle: Number((this.luaCamAngle || 0).toFixed(2)),
          hudZoom: Number((this.luaHudZoom ?? 1).toFixed(3)),
          hudAngle: Number((this.luaHudAngle || 0).toFixed(2)),
        },
        scripts: {
          luaCount: this.luaRuntimes?.length || 0,
          hscriptCount: this.hxRuntimes?.length || 0,
          luaSprites: this.luaSprites?.size || 0,
          activeTweens: this.tweens?.size || 0,
          activeTimers: this.luaTimers?.size || 0,
        },
        unknownLuaApis: Array.from(this.modDebugUnknownApis || []),
        hscriptErrors: hxErrors,
      };
    }

    _drawDebugOverlay(ctx, timeSec) {
      const nowMs = (timeSec || 0) * 1000;
      if (this.debugLastFrameMs > 0) {
        const dt = nowMs - this.debugLastFrameMs;
        if (dt > 0) this.debugFps = Math.round(1000 / dt);
      }
      this.debugLastFrameMs = nowMs;
      const r = this.getModDebugReport();
      const lines = [
        `FANG DEBUG (F3)  |  FPS: ${this.debugFps}  |  ${r.renderer}`,
        `Song: ${r.song.title || '-'} [${r.song.difficulty || '-'}]  Mode: ${r.song.mode}`,
        `Beat: ${r.song.curBeat}  Step: ${r.song.curStep}  BPM: ${Math.round(r.song.bpm)}  Time: ${(r.song.timeMs / 1000).toFixed(2)}s`,
        `Cam: zoom=${r.camera.zoom} angle=${r.camera.angle}  HUD: zoom=${r.camera.hudZoom} angle=${r.camera.hudAngle}`,
        `Scripts: Lua=${r.scripts.luaCount} HX=${r.scripts.hscriptCount} Sprites=${r.scripts.luaSprites} Tweens=${r.scripts.activeTweens}`,
        `Unknown Lua APIs (${r.unknownLuaApis.length}): ${r.unknownLuaApis.slice(0, 6).join(', ') || 'none'}`,
        `HX Errors (${r.hscriptErrors.length}): ${r.hscriptErrors[0]?.error?.slice(0, 60) || 'none'}`,
      ];
      ctx.save();
      ctx.font = '600 12px monospace';
      const pad = 10;
      const lh = 16;
      const boxW = Math.min(this.width - 20, 490);
      const boxH = lines.length * lh + pad * 2;
      ctx.fillStyle = 'rgba(10, 12, 24, 0.82)';
      ctx.strokeStyle = 'rgba(255, 222, 59, 0.7)';
      ctx.lineWidth = 1;
      ctx.fillRect(10, 10, boxW, boxH);
      ctx.strokeRect(10, 10, boxW, boxH);
      ctx.fillStyle = '#f6f8ff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      lines.forEach((line, i) => {
        ctx.fillStyle = i === 0 ? '#ffde3b' : (i >= 5 && (r.unknownLuaApis.length || r.hscriptErrors.length)) ? '#ff8b8b' : '#e6ecff';
        ctx.fillText(line, 10 + pad, 10 + pad + i * lh, boxW - pad * 2);
      });
      ctx.restore();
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
      const receptor = (side, lane) => this._cnStrumLines?.[this.chart?.primaryLines?.[side]]?.members?.[lane];
      const dx = (side, lane) => { const r = receptor(side, lane); return r ? (r.x - r._initialX) * this.width / 1280 : 0; };
      const dy = (side, lane) => { const r = receptor(side, lane); return r ? (r.y - r._initialY) * this.height / 720 : 0; };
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
      const customReceptor = (side, lane, anim) => {
        const lineIndex = this.chart?.primaryLines?.[side];
        const strum = this._cnStrumLines?.[lineIndex]?.members?.[lane];
        if (!strum?._customStrum) return false;
        strum.playAnim?.(anim, false);
        return true;
      };

      for (let i = 0; i < 4; i++) {
        if (!l.compact && !customReceptor('opp', i, this.oppReceptorFlash[i] > 0.25 ? 'confirm' : 'static')) {
          const flash = this.oppReceptorFlash[i];
          const drawnOpp = defaultAtlas && drawNoteFn && drawNoteFn(
            ctx, defaultAtlas, i, flash > 0.25 ? 'confirm' : 'static',
            l.oppX + i * l.spacing + dx('opp', i), l.receptorY + this.noteYOffsets[i] + dy('opp', i),
            targetArrowSize * (1 + flash * 0.12),
            0.9 * this.noteAlphaOverrides[i], this.noteAngleOffsets[i]
          );
          if (!drawnOpp) {
            this._drawArrow(
              ctx, l.oppX + i * l.spacing + dx('opp', i), l.receptorY + this.noteYOffsets[i] + dy('opp', i), i,
              l.arrowRadius * (1 + flash * 0.14),
              flash > 0.2 ? colors[i] : 'rgba(20, 14, 42, 0.72)',
              flash > 0.2 ? '#fff' : INK, 0.9 * this.noteAlphaOverrides[i],
              'normal', this.noteAngleOffsets[i]
            );
          }
        }

        const pFlash = Math.max(this.receptorFlash[i], this.laneHeld[i] ? 0.55 : 0);
        const recKind = this.receptorFlash[i] > 0.35 ? 'confirm' : this.laneHeld[i] ? 'pressed' : 'static';
        if (customReceptor('player', i, recKind)) continue;
        const drawnPly = defaultAtlas && drawNoteFn && drawNoteFn(
          ctx, defaultAtlas, i, recKind,
          l.playerX + i * l.spacing + dx('player', i), l.receptorY + this.noteYOffsets[i + 4] + dy('player', i),
          targetArrowSize * (this.laneHeld[i] ? 0.94 : 1 + pFlash * 0.08),
          this.noteAlphaOverrides[i + 4], this.noteAngleOffsets[i + 4]
        );
        if (!drawnPly) {
          this._drawArrow(
            ctx, l.playerX + i * l.spacing + dx('player', i), l.receptorY + this.noteYOffsets[i + 4] + dy('player', i), i,
            l.arrowRadius * (this.laneHeld[i] ? 0.92 : 1 + pFlash * 0.1),
            pFlash > 0.2 ? colors[i] : 'rgba(20, 14, 42, 0.72)',
            pFlash > 0.2 ? '#fff' : '#d6d0f5', this.noteAlphaOverrides[i + 4],
            'normal', this.noteAngleOffsets[i + 4]
          );
        }
      }

      if (!this.chart) return;

      const speed = Math.max(0.00001, Math.abs(speedPxPerMs));
      const visibleMs = (this.height + 600) / speed;
      const endIndex = lowerNoteBound(this.chart.notes, songTime + visibleMs);
      let startIndex = 0, hi = endIndex;
      const prefix = this._noteEndPrefix;
      if (prefix) {
        while (startIndex < hi) {
          const mid = (startIndex + hi) >>> 1;
          if (prefix[mid] < songTime - visibleMs - 450) startIndex = mid + 1;
          else hi = mid;
        }
      }
      for (let i = startIndex; i < endIndex; i++) {
        const n = this.chart.notes[i];
        if (n.side === 'opp' && l.compact) continue;
        if (n.hit && (!n.sustain || songTime > n.time + n.sustain)) continue;
        if (n.missed && songTime > n.time + 450) continue;

        const baseX = n.side === 'player' ? l.playerX : l.oppX;
        const dt = n.time - songTime;
        const mc = this.modchart ? this.modchart[n.side === 'player' ? 1 : 0] : null;
        let modX = 0;
        let modY = 0;
        let modScale = 1;
        if (mc) {
          const songSec = songTime * 0.001;
          const distNorm = Math.max(0, Math.min(1.5, Math.abs(dt) / 900));
          if (Math.abs(mc.drunk) > 0.005) {
            modX += Math.cos(songSec * 2.4 + n.lane * 0.8 + dt * 0.003) * 56 * mc.drunk;
          }
          if (Math.abs(mc.drunkZ) > 0.005) {
            const z = Math.cos(songSec * 2.1 + n.lane * 0.75 + dt * 0.0028) * 0.25 * mc.drunkZ;
            modScale = Math.max(0.55, Math.min(1.45, 1 + z));
          }
          if (Math.abs(mc.wave) > 0.005) {
            modY += Math.sin(songSec * 3.2 + n.lane * 0.9 + dt * 0.004) * 32 * mc.wave;
          }
          if (Math.abs(mc.boost) > 0.005) {
            const b = Math.max(-2.5, Math.min(2.5, mc.boost));
            modY += Math.sin(distNorm * Math.PI * 0.5) * 34 * b * dir;
          }
          if (Math.abs(mc.brake) > 0.005) {
            const br = Math.max(-2.5, Math.min(2.5, mc.brake));
            modY -= Math.sin(distNorm * Math.PI * 0.5) * 24 * br * dir;
          }
        }
        const x = baseX + n.lane * l.spacing + modX + dx(n.side, n.lane);
        const y = l.receptorY + dt * speedPxPerMs * dir + modY + dy(n.side, n.lane);

        const tailEndY = l.receptorY + (dt + (n.sustain || 0)) * speedPxPerMs * dir + dy(n.side, n.lane);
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
            x, y, targetArrowSize * modScale, alpha, this.noteAngleOffsets[slotIdx]
          );
          if (!drawnNote) {
            this._drawArrow(
              ctx, x, y, n.lane, l.arrowRadius * 0.98 * modScale,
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
