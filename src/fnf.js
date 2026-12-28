/* ==========================================================================
   FANG & FUNK — Full FNF / PsychEngine Compatibility Layer v3.0
   - Sparrow XML + PNG spritesheet parser (ALL animations, rotated frames)
   - Exact PsychEngine character JSON support:
       position, camera_position, scale, flip_x, sing_duration,
       healthicon, healthbar_colors, no_antialiasing,
       ALL animations[] with exact offsets, fps, loop, indices
   - World-space PsychEngine draw mode + normalized fallback draw mode
   - Full chart parser: stage, gfVersion, gfSection, altAnim, noteTypes,
     BPM changes, sectionFocus, and inline events
   ========================================================================== */

(function () {
  function classifyAnimPrefix(prefix) {
    const p = prefix.toLowerCase();
    if (p.includes('miss')) {
      if (p.includes('left')) return 'singLEFTmiss';
      if (p.includes('down')) return 'singDOWNmiss';
      if (p.includes('up')) return 'singUPmiss';
      if (p.includes('right')) return 'singRIGHTmiss';
      return 'singLEFTmiss';
    }
    const isAlt = p.includes('-alt') || p.includes(' alt');
    if (p.includes('left') && (p.includes('sing') || p.includes('note') || p.startsWith('left'))) return isAlt ? 'singLEFT-alt' : 'singLEFT';
    if (p.includes('down') && (p.includes('sing') || p.includes('note') || p.startsWith('down'))) return isAlt ? 'singDOWN-alt' : 'singDOWN';
    if (p.includes('up')   && (p.includes('sing') || p.includes('note') || p.startsWith('up')))   return isAlt ? 'singUP-alt' : 'singUP';
    if (p.includes('right') && (p.includes('sing') || p.includes('note') || p.startsWith('right'))) return isAlt ? 'singRIGHT-alt' : 'singRIGHT';
    if (p.includes('danceleft')) return 'danceLeft';
    if (p.includes('danceright')) return 'danceRight';
    if (p.includes('cheer') || p.includes('hey')) return 'hey';
    if (p.includes('sad') || p.includes('scared') || p.includes('cry')) return 'scared';
    if (p.includes('idle') || p.includes('dance')) return isAlt ? 'idle-alt' : 'idle';
    return null;
  }

  // Canonical alias map so callers can pass either short ('left') or PsychEngine ('singLEFT')
  const ANIM_ALIASES = {
    left: 'singLEFT',
    down: 'singDOWN',
    up: 'singUP',
    right: 'singRIGHT',
    miss: 'singLEFTmiss',
    missLeft: 'singLEFTmiss',
    missDown: 'singDOWNmiss',
    missUp: 'singUPmiss',
    missRight: 'singRIGHTmiss',
    cheer: 'hey',
    sad: 'scared',
  };

  function parseXmlFrames(xmlText) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    if (doc.querySelector('parsererror')) {
      throw new Error('Invalid Sparrow XML spritesheet.');
    }
    const subTextures = Array.from(doc.querySelectorAll('SubTexture'));
    if (subTextures.length === 0) {
      throw new Error('No <SubTexture> entries found in XML.');
    }

    const groups = new Map();
    subTextures.forEach((el) => {
      const fullName = el.getAttribute('name') || '';
      const prefix = fullName.replace(/\d+$/, '').trim();
      const frame = {
        name: fullName,
        x: Number(el.getAttribute('x')) || 0,
        y: Number(el.getAttribute('y')) || 0,
        w: Number(el.getAttribute('width')) || 0,
        h: Number(el.getAttribute('height')) || 0,
        frameX: Number(el.getAttribute('frameX')) || 0,
        frameY: Number(el.getAttribute('frameY')) || 0,
        frameW: Number(el.getAttribute('frameWidth')) || Number(el.getAttribute('width')) || 0,
        frameH: Number(el.getAttribute('frameHeight')) || Number(el.getAttribute('height')) || 0,
        rotated: el.getAttribute('rotated') === 'true',
      };
      if (!groups.has(prefix)) groups.set(prefix, []);
      groups.get(prefix).push(frame);
    });

    groups.forEach((frames) => frames.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
    return groups;
  }

  function findFramesByPrefix(groups, wantedPrefix) {
    const wanted = String(wantedPrefix || '').trim().toLowerCase();
    if (!wanted) return null;
    // Strip trailing digits only, keep trailing slashes like "Connor/Left/"
    // 1. Exact case-insensitive match
    for (const [k, v] of groups.entries()) {
      if (k.toLowerCase() === wanted) return v;
    }
    // 2. Prefix startsWith match (e.g. "Connor/Left/" matches "Connor/Left/0000")
    for (const [k, v] of groups.entries()) {
      if (k.toLowerCase().startsWith(wanted)) return v;
    }
    // 3. Match without trailing slash if XML uses "Connor/Left" and JSON uses "Connor/Left/"
    const wNoSlash = wanted.replace(/\/+$/, '');
    for (const [k, v] of groups.entries()) {
      const kNoSlash = k.toLowerCase().replace(/\/+$/, '');
      if (kNoSlash === wNoSlash || kNoSlash.startsWith(wNoSlash)) return v;
    }
    // XML frame names can themselves end in digits (e.g. "NOTE UP0").
    // Grouping strips the entire numeric suffix, including that part of the prefix.
    const matches = [];
    for (const frames of groups.values()) {
      for (const frame of frames) {
        const name = frame.name.toLowerCase();
        if (name.startsWith(wanted) && /^\d*$/.test(name.slice(wanted.length))) matches.push(frame);
      }
    }
    if (matches.length) return matches.sort((a, b) => a.name.localeCompare(b.name));
    return null;
  }

  function parseSparrowAtlas(xmlText, img, options = {}) {
    const groups = parseXmlFrames(xmlText);
    const charDef = options.charDef || null;

    // animations: { [animName]: { frames, fps, loop, offsets: [ox, oy] } }
    const animations = {};

    // First auto-detect from XML prefixes as baseline
    groups.forEach((frames, prefix) => {
      const slot = classifyAnimPrefix(prefix);
      if (slot && !animations[slot]) {
        animations[slot] = {
          frames,
          fps: 24,
          loop: slot === 'idle' || slot === 'idle-alt',
          offsets: [0, 0],
        };
      }
      // Also store raw prefix so Play Animation can find arbitrary animations
      if (!animations[prefix]) {
        animations[prefix] = { frames, fps: 24, loop: false, offsets: [0, 0] };
      }
    });

    // Override with EXACT PsychEngine character JSON animations[] (offsets, fps, loop, indices!)
    if (charDef && Array.isArray(charDef.animations)) {
      charDef.animations.forEach((a) => {
        if (!a || !a.anim || !a.name) return;
        let frames = findFramesByPrefix(groups, a.name);
        if (!frames || !frames.length) return;
        if (Array.isArray(a.indices) && a.indices.length > 0) {
          const picked = a.indices.map((idx) => frames[idx]).filter(Boolean);
          if (picked.length > 0) frames = picked;
        }
        animations[a.anim] = {
          frames,
          fps: Number(a.fps) > 0 ? Number(a.fps) : 24,
          loop: Boolean(a.loop),
          offsets: Array.isArray(a.offsets) ? [Number(a.offsets[0]) || 0, Number(a.offsets[1]) || 0] : [0, 0],
        };
      });
    }

    // Ensure idle fallback
    if (!animations.idle) {
      if (animations.danceLeft) {
        animations.idle = animations.danceLeft;
      } else {
        const firstKey = Object.keys(animations)[0];
        if (firstKey) animations.idle = animations[firstKey];
      }
    }

    const idleFrame = animations.idle?.frames?.[0];
    // Pixel characters often have very small source frames and a large scale.
    // Their hitbox and camera midpoint must use the actual unscaled frame size.
    const refWidth = idleFrame?.frameW || idleFrame?.w || 260;
    const refHeight = idleFrame?.frameH || idleFrame?.h || 360;

    const pos = Array.isArray(charDef?.position) ? [Number(charDef.position[0]) || 0, Number(charDef.position[1]) || 0] : [0, 0];
    const camPos = Array.isArray(charDef?.camera_position) ? [Number(charDef.camera_position[0]) || 0, Number(charDef.camera_position[1]) || 0] : [0, 0];
    const colors = Array.isArray(charDef?.healthbar_colors) && charDef.healthbar_colors.length >= 3
      ? `rgb(${charDef.healthbar_colors[0]}, ${charDef.healthbar_colors[1]}, ${charDef.healthbar_colors[2]})`
      : null;

    return {
      img,
      animations,
      refWidth,
      refHeight,
      flipX: charDef ? Boolean(charDef.flip_x) : Boolean(options.flipX),
      flipY: charDef ? Boolean(charDef.flip_y) : Boolean(options.flipY),
      scale: charDef?.scale ? Number(charDef.scale) : (options.scaleMul || 1.0),
      position: pos,
      cameraPosition: camPos,
      singDuration: charDef?.sing_duration ? Number(charDef.sing_duration) : 4.0,
      noAntialiasing: Boolean(charDef?.no_antialiasing),
      healthIconName: charDef?.healthicon ? String(charDef.healthicon) : null,
      healthBarColor: colors,
      name: options.name || charDef?.healthicon || 'character',
    };
  }

  function resolveCharacterAnimation(animations, name) {
    if (!name) return null;
    const raw = String(name);
    const find = value => {
      if (animations[value]) return value;
      const lower = value.toLowerCase();
      return Object.keys(animations).find(key => key.toLowerCase() === lower) || null;
    };
    const exact = find(raw) || find(ANIM_ALIASES[raw] || raw);
    if (exact) return exact;
    const direction = raw.match(/(?:sing)?(left|down|up|right)/i)?.[1];
    if (direction) {
      const dir = direction.toUpperCase();
      if (/miss/i.test(raw)) return find('sing' + dir + 'miss') || find(direction + 'miss');
      const suffix = /alt/i.test(raw) ? '-alt' : '';
      return find('sing' + dir + suffix) || find('sing' + dir) ||
        find(direction) || find(direction + suffix);
    }
    return null;
  }

  function createSpriteController(atlas) {
    return {
      atlas,
      anim: 'idle',
      idleSuffix: '', // set via "Alt Idle Animation" event (e.g. "-alt")
      timer: 0,
      frameIdx: 0,
      finished: false,
      flipX: atlas.flipX,
      flipY: Boolean(atlas.flipY),
      scale: atlas.scale,
      healthIconImg: null,
      healthBarColor: atlas.healthBarColor,

      hasAnim(name) {
        return Boolean(resolveCharacterAnimation(this.atlas.animations, name));
      },

      play(poseName, restart = false) {
        if (!poseName) return;
        const requestedPose = String(poseName);
        const directionalFallback = /miss/i.test(requestedPose)
          ? resolveCharacterAnimation(this.atlas.animations, requestedPose.replace(/miss/ig, ''))
          : null;
        const missFallback = /miss/i.test(requestedPose)
          ? ['singLEFTmiss', 'singDOWNmiss', 'singUPmiss', 'singRIGHTmiss']
            .map((name) => resolveCharacterAnimation(this.atlas.animations, name))
            .find(Boolean)
          : null;
        const target = resolveCharacterAnimation(this.atlas.animations, requestedPose) || directionalFallback || missFallback ||
          resolveCharacterAnimation(this.atlas.animations, 'idle');
        if (!target) return;
        // Flixel restarts a finished animation even when force is false.
        // Scripts often replay the same singing pose on successive notes.
        if (this.anim !== target || restart || this.finished) {
          this.anim = target;
          this.timer = 0;
          this.frameIdx = 0;
          this.finished = false;
        }
      },

      dance(beatBool) {
        const suf = this.idleSuffix || '';
        const dl = `danceLeft${suf}`;
        const dr = `danceRight${suf}`;
        const id = `idle${suf}`;
        if (this.atlas.animations[dl] && this.atlas.animations[dr]) {
          this.play(beatBool ? dl : dr, true);
        } else if (this.atlas.animations.danceLeft && this.atlas.animations.danceRight && !suf) {
          this.play(beatBool ? 'danceLeft' : 'danceRight', true);
        } else if (this.atlas.animations[id]) {
          // Only restart normal idle every 2 beats (or when previous idle finished) so GF isn't 2x speed!
          this.play(id, true);
        } else {
          this.play('idle', true);
        }
      },

      usesDancePairs() {
        const suf = this.idleSuffix || '';
        return Boolean(
          (this.atlas.animations[`danceLeft${suf}`] && this.atlas.animations[`danceRight${suf}`]) ||
          (this.atlas.animations.danceLeft && this.atlas.animations.danceRight && !suf)
        );
      },

      update(dt) {
        const entry = this.atlas.animations[this.anim] || this.atlas.animations.idle;
        if (!entry || !entry.frames?.length || this.finished) return;
        this.timer += dt;
        const frameDur = 1 / (entry.fps || 24);
        if (this.timer >= frameDur) {
          const advance = Math.floor(this.timer / frameDur);
          this.timer -= advance * frameDur;
          if (entry.loop) {
            this.frameIdx = (this.frameIdx + advance) % entry.frames.length;
          } else {
            const next = this.frameIdx + advance;
            if (next >= entry.frames.length) {
              const loopName = `${this.anim}-loop`;
              if (this.atlas.animations[loopName]) {
                const remaining = (next - entry.frames.length) * frameDur + this.timer;
                this.play(loopName, true);
                if (remaining > 0) this.update(remaining);
                return;
              }
              this.frameIdx = entry.frames.length - 1;
              this.finished = true;
            } else {
              this.frameIdx = next;
            }
          }
        }
      },

      getWorldDrawSpec(worldX, worldY, flipForPlayer = false) {
        const entry = this.atlas.animations[this.anim] || this.atlas.animations.idle;
        if (!entry || !entry.frames || !entry.frames.length) return null;
        const f = entry.frames[Math.min(entry.frames.length - 1, this.frameIdx)];
        const scale = this.scale || 1.0;
        const [animOx, animOy] = entry.offsets || [0, 0];
        const doFlip = flipForPlayer ? !this.flipX : this.flipX;
        const doFlipY = Boolean(this.flipY);
        const drawW = f.w * scale;
        const drawH = f.h * scale;
        const fx = -f.frameX * scale;
        const fy = -f.frameY * scale;
        const cx = worldX + (this.atlas.refWidth * scale) * 0.5;
        const cy = worldY + (this.atlas.refHeight * scale) * 0.5;
        const x = worldX - animOx * (doFlip ? -1 : 1);
        const y = worldY - animOy;
        return {
          img: this.atlas.img,
          f,
          scale,
          doFlip,
          doFlipY,
          cx,
          cy,
          dx: x + fx,
          dy: y + fy,
          dw: drawW,
          dh: drawH,
          nearest: Boolean(this.atlas.noAntialiasing),
        };
      },

      // Exact PsychEngine / Codename world-space rendering (supports Sparrow & FlxAnimate!)
      drawWorld(ctx, worldX, worldY, flipForPlayer = false, tintHex = null, tintFn = null) {
        const entry = this.atlas.animations[this.anim] || this.atlas.animations.idle;
        if (!entry) return;
        const img = this.atlas.img;
        const scale = this.scale || 1.0;
        const [animOx, animOy] = entry.offsets || [0, 0];
        const doFlip = flipForPlayer ? !this.flipX : this.flipX;
        const doFlipY = Boolean(this.flipY);

        // Full animated FlxAnimate limb compositing (Canvas 2D fallback)
        if (this.atlas.isFlxAnimate && typeof this.atlas.getFramePieces === 'function') {
          const pieces = this.atlas.getFramePieces(this.anim, this.frameIdx);
          if (!pieces.length) return;
          ctx.save();
          if (this.atlas.noAntialiasing) ctx.imageSmoothingEnabled = false;
          const cx = worldX + (this.atlas.refWidth * scale) * 0.5;
          if (doFlip) {
            ctx.translate(cx, 0);
            ctx.scale(-1, 1);
            ctx.translate(-cx, 0);
          }
          if (doFlipY) {
            const cy = worldY + (this.atlas.refHeight * scale) * 0.5;
            ctx.translate(0, cy);
            ctx.scale(1, -1);
            ctx.translate(0, -cy);
          }
          const baseX = worldX - animOx * (doFlip ? -1 : 1);
          const baseY = worldY - animOy;
          ctx.translate(baseX, baseY);
          ctx.scale(scale, scale);
          for (const p of pieces) {
            const s = p.sprite;
            const m = p.mat;
            ctx.save();
            ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
            if (tintFn && tintHex && tintHex.toUpperCase() !== '#FFFFFF') {
              tintFn(ctx, img, s.x, s.y, s.w, s.h, 0, 0, s.w, s.h, tintHex);
            } else if (s.rotated) {
              ctx.translate(s.h * 0.5, s.w * 0.5);
              ctx.rotate(-Math.PI / 2);
              ctx.drawImage(img, s.x, s.y, s.w, s.h, -s.w * 0.5, -s.h * 0.5, s.w, s.h);
            } else {
              ctx.drawImage(img, s.x, s.y, s.w, s.h, 0, 0, s.w, s.h);
            }
            ctx.restore();
          }
          ctx.restore();
          return;
        }

        if (!entry.frames || !entry.frames.length) return;
        const f = entry.frames[Math.min(entry.frames.length - 1, this.frameIdx)];

        const baseX = worldX;
        const baseY = worldY;

        ctx.save();
        if (this.atlas.noAntialiasing) ctx.imageSmoothingEnabled = false;

        const drawW = f.w * scale;
        const drawH = f.h * scale;
        const fx = -f.frameX * scale;
        const fy = -f.frameY * scale;

        // Use exact PsychEngine hitbox/midpoint origin (frameWidth * scale, frameHeight * scale)
        // so flipping horizontally never jumps when switching animations!
        const cx = baseX + (this.atlas.refWidth * scale) * 0.5;
        if (doFlip) {
          ctx.translate(cx, 0);
          ctx.scale(-1, 1);
          ctx.translate(-cx, 0);
        }
        if (doFlipY) {
          const cy = baseY + (this.atlas.refHeight * scale) * 0.5;
          ctx.translate(0, cy);
          ctx.scale(1, -1);
          ctx.translate(0, -cy);
        }

        // Apply per-animation offset after flip (matches FlxSprite offset.set)
        const x = baseX - animOx * (doFlip ? -1 : 1);
        const y = baseY - animOy;

        const blit = (dx, dy) => {
          if (tintFn && tintHex && tintHex.toUpperCase() !== '#FFFFFF') {
            tintFn(ctx, img, f.x, f.y, f.w, f.h, dx, dy, drawW, drawH, tintHex);
          } else {
            ctx.drawImage(img, f.x, f.y, f.w, f.h, dx, dy, drawW, drawH);
          }
        };

        if (f.rotated) {
          ctx.save();
          ctx.translate(x + fx + drawH * 0.5, y + fy + drawW * 0.5);
          ctx.rotate(-Math.PI / 2);
          blit(-drawW * 0.5, -drawH * 0.5);
          ctx.restore();
        } else {
          blit(x + fx, y + fy);
        }
        ctx.restore();
      },

      // Normalized fallback draw for standalone FNF Pack loader without a stage.json
      draw(ctx, x, baseY, stageScale, beatPulse) {
        const entry = this.atlas.animations[this.anim] || this.atlas.animations.idle;
        if (!entry || !entry.frames || !entry.frames.length) return;
        const f = entry.frames[Math.min(entry.frames.length - 1, this.frameIdx)];
        const img = this.atlas.img;

        const targetH = 265 * stageScale * (this.scale || 1.0);
        const s = targetH / Math.max(80, this.atlas.refHeight);
        const bop = this.anim.startsWith('idle') ? 1 + beatPulse * 0.025 : 1;
        const [animOx, animOy] = entry.offsets || [0, 0];

        ctx.save();
        if (this.atlas.noAntialiasing) ctx.imageSmoothingEnabled = false;
        ctx.translate(x - animOx * s * 0.65, baseY - animOy * s * 0.65);
        ctx.scale((this.flipX ? -1 : 1) * bop, bop);

        const drawW = f.w * s;
        const drawH = f.h * s;
        const fw = (f.frameW || f.w) * s;
        const fh = (f.frameH || f.h) * s;
        const ox = -fw * 0.5 - f.frameX * s;
        const oy = -fh - f.frameY * s;

        if (f.rotated) {
          ctx.translate(ox + drawH * 0.5, oy + drawW * 0.5);
          ctx.rotate(-Math.PI / 2);
          ctx.drawImage(img, f.x, f.y, f.w, f.h, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
        } else {
          ctx.drawImage(img, f.x, f.y, f.w, f.h, ox, oy, drawW, drawH);
        }
        ctx.restore();
      },
    };
  }

  function loadImageFromFile(file) {
    // Prefer createImageBitmap for zero-stutter GPU-ready decoding off the main thread
    if (typeof window.createImageBitmap === 'function') {
      return window.createImageBitmap(file).catch(() => loadImageElementFallback(file));
    }
    return loadImageElementFallback(file);
  }

  function loadImageElementFallback(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        const done = () => {
          URL.revokeObjectURL(url);
          resolve(img);
        };
        if (typeof img.decode === 'function') {
          img.decode().then(done, done);
        } else {
          done();
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error(`Failed to load image: ${file.name}`));
      };
      img.src = url;
    });
  }

  async function loadCharacterFromFiles(pngFile, xmlFile, options = {}) {
    const [xmlText, img] = await Promise.all([
      xmlFile.text(),
      loadImageFromFile(pngFile),
    ]);
    const atlas = parseSparrowAtlas(xmlText, img, options);
    return createSpriteController(atlas);
  }

  function classifyFnfBundle(files) {
    const list = Array.from(files || []);
    const result = {
      charts: [],
      inst: null,
      voices: null,
      voicesPlayer: null,
      voicesOpp: null,
      xmlFiles: [],
      pngFiles: [],
      stageBg: null,
    };

    list.forEach((f) => {
      const name = f.name.toLowerCase();
      if (name.endsWith('.json')) result.charts.push(f);
      else if (/\.(ogg|mp3|wav|m4a|flac)$/.test(name)) {
        if (name.includes('inst')) result.inst = f;
        else if (name.includes('voices-player') || name.includes('voices_player') || name.includes('voices-bf')) result.voicesPlayer = f;
        else if (name.includes('voices-opponent') || name.includes('voices_opponent') || name.includes('voices-dad')) result.voicesOpp = f;
        else if (name.includes('voice')) result.voices = f;
        else if (!result.inst) result.inst = f;
      } else if (name.endsWith('.xml')) result.xmlFiles.push(f);
      else if (/\.(png|jpg|jpeg|webp)$/.test(name)) result.pngFiles.push(f);
    });

    const pairs = [];
    const usedPngs = new Set();
    result.xmlFiles.forEach((xml) => {
      const base = xml.name.replace(/\.xml$/i, '').toLowerCase();
      const match = result.pngFiles.find((p) => p.name.replace(/\.(png|jpg|jpeg|webp)$/i, '').toLowerCase() === base);
      if (match) {
        pairs.push({ name: base, xml, png: match });
        usedPngs.add(match);
      }
    });
    result.spritePairs = pairs;
    result.stageBg = result.pngFiles.find(
      (p) => !usedPngs.has(p) && /(stage|bg|back|sky)/.test(p.name.toLowerCase())
    ) || null;
    return result;
  }

  // Full PsychEngine Chart JSON parser
  function parsePsychChartFull(json, fallbackName = 'FNF SONG') {
    const song = json.song || json;
    if (!song || !Array.isArray(song.notes)) {
      throw new Error('Invalid FNF / PsychEngine JSON (missing song.notes array).');
    }

    const baseBpm = Number(song.bpm) || 120;
    const speed = Number(song.speed) || 2.0;
    const needsVoices = song.needsVoices !== false;
    const notes = [];
    const sections = [];
    const bpmChanges = [{ time: 0, bpm: baseBpm }];
    const sectionFocus = [];

    let currentTimeMs = 0;
    let currentBpm = baseBpm;
    let maxMs = 20000;

    song.notes.forEach((sec) => {
      if (sec.changeBPM && Number(sec.bpm) > 20) {
        currentBpm = Number(sec.bpm);
        bpmChanges.push({ time: currentTimeMs, bpm: currentBpm });
      }
      const stepMs = (60000 / currentBpm) / 4;
      const stepsInSec = Number(sec.lengthInSteps) || 16;
      const secDurMs = stepsInSec * stepMs;
      const mustHit = Boolean(sec.mustHitSection);
      const gfSection = Boolean(sec.gfSection);
      const secAltAnim = Boolean(sec.altAnim);

      sectionFocus.push({
        startMs: currentTimeMs,
        endMs: currentTimeMs + secDurMs,
        mustHit,
        gfSection,
      });

      const secNotes = [];
      const arr = Array.isArray(sec.sectionNotes) ? sec.sectionNotes : [];
      arr.forEach((n) => {
        const time = Number(n[0]);
        const rawLane = Number(n[1]);
        const sustain = Number(n[2]) || 0;
        const rawType = String(n[3] || '');
        const lowType = rawType.toLowerCase();
        if (!Number.isFinite(time) || !Number.isInteger(rawLane) || rawLane < 0 || rawLane > 7) return;

        let noteType = 'normal';
        let altAnim = secAltAnim;
        let gfNote = gfSection && ((mustHit && rawLane < 4) || (!mustHit && rawLane < 4));
        let noAnim = false;

        if (lowType.includes('hurt') || lowType.includes('mine') || lowType.includes('hazard')) noteType = 'mine';
        else if (lowType.includes('gold') || lowType.includes('fever')) noteType = 'gold';
        else if (lowType.includes('alt')) altAnim = true;
        else if (lowType.includes('gf')) gfNote = true;
        else if (lowType.includes('no animation')) noAnim = true;

        const lane = rawLane % 4;
        const side = mustHit ? (rawLane < 4 ? 'player' : 'opp') : (rawLane < 4 ? 'opp' : 'player');

        notes.push({
          time: Math.round(time),
          lane,
          side,
          sustain: Math.round(sustain),
          noteType,
          fnfNoteType: rawType,
          altAnim,
          gfNote,
          noAnim,
          pitch: null,
          hit: false,
          missed: false,
          sustainHeld: false,
          sustainComplete: false,
        });
        maxMs = Math.max(maxMs, time + sustain + 2000);
        const relStep = Math.max(0, Math.min(stepsInSec - 1, Math.round((time - currentTimeMs) / stepMs)));
        secNotes.push([relStep, lane, Math.round(sustain / stepMs), side, noteType]);
      });

      sections.push({ mustHit, gfSection, notes: secNotes });
      currentTimeMs += secDurMs;
    });

    notes.sort((a, b) => a.time - b.time);

    const events = [];
    if (Array.isArray(song.events)) {
      song.events.forEach((evBlock) => {
        if (!Array.isArray(evBlock) || evBlock.length < 2) return;
        const evTime = Number(evBlock[0]);
        const list = Array.isArray(evBlock[1]) ? evBlock[1] : [];
        list.forEach((ev) => {
          if (!Array.isArray(ev) || !ev[0]) return;
          events.push({
            time: Math.round(evTime),
            name: String(ev[0]),
            value1: String(ev[1] ?? ''),
            value2: String(ev[2] ?? ''),
            fired: false,
          });
        });
      });
    }
    events.sort((a, b) => a.time - b.time);

    return {
      title: String(song.song || fallbackName).toUpperCase(),
      bpm: baseBpm,
      speed,
      stage: String(song.stage || 'stage'),
      arrowSkin: song.arrowSkin ? String(song.arrowSkin) : '',
      splashSkin: song.splashSkin ? String(song.splashSkin) : '',
      needsVoices,
      player1: String(song.player1 || 'bf'),
      player2: String(song.player2 || 'dad'),
      gfVersion: String(song.gfVersion || song.player3 || 'gf'),
      notes,
      events,
      sections,
      bpmChanges,
      sectionFocus,
      durationMs: Math.round(maxMs),
    };
  }

  // ---- PsychEngine / FNF Sparrow Note Skin & Arrow Atlas Parser ----
  const NOTE_COLOR_NAMES = ['purple', 'blue', 'green', 'red'];
  const RECEPTOR_DIRS = ['LEFT', 'DOWN', 'UP', 'RIGHT'];
  const PRESS_DIRS = ['left', 'down', 'up', 'right'];

  function parseNoteAtlas(xmlText, img) {
    const groups = parseXmlFrames(xmlText);
    const findFirst = (candidates) => {
      for (const c of candidates) {
        const res = findFramesByPrefix(groups, c);
        if (res && res.length) return res;
      }
      return null;
    };

    const lanes = [0, 1, 2, 3].map((lane) => {
      const col = NOTE_COLOR_NAMES[lane];
      const rDir = RECEPTOR_DIRS[lane];
      const pDir = PRESS_DIRS[lane];
      return {
        static: findFirst([`arrow${rDir}`, `arrow ${pDir}`, `${pDir} static`]),
        press: findFirst([`${pDir} press`, `press ${pDir}`]),
        confirm: findFirst([`${pDir} confirm`, `confirm ${pDir}`]),
        note: findFirst([`${col}0`, `${col}`])?.filter((f) => {
          const n = f.name.toLowerCase();
          return !n.includes('hold') && !n.includes('end');
        }) || null,
        hold: findFirst([`${col} hold piece`, `${col} hold`, `hold piece ${col}`]),
        holdEnd: findFirst([
          `${col} hold end`,
          col === 'purple' ? 'pruple end hold' : `${col} end hold`,
          `${col} end`,
        ]),
      };
    });

    // If any lane found a note or receptor, return usable atlas
    const hasAny = lanes.some((l) => (l.note && l.note.length) || (l.static && l.static.length));
    if (!hasAny) return null;

    return { img, lanes };
  }

  function drawNoteAtlasFrame(ctx, atlas, lane, kind, x, y, targetSize, alpha = 1, angleDeg = 0, frameIndex = 0) {
    if (!atlas || !atlas.img) return false;
    const laneData = atlas.lanes[lane];
    if (!laneData) return false;
    const frames = laneData[kind];
    if (!frames || !frames.length) return false;
    const f = frames[frameIndex % frames.length];
    const maxDim = Math.max(f.frameW || f.w || 1, f.frameH || f.h || 1);
    const scale = targetSize / maxDim;
    const dw = f.w * scale;
    const dh = f.h * scale;

    ctx.save();
    ctx.translate(x, y);
    if (angleDeg) ctx.rotate((angleDeg * Math.PI) / 180);
    ctx.globalAlpha = alpha;
    if (f.rotated) {
      ctx.rotate(-Math.PI / 2);
      ctx.drawImage(atlas.img, f.x, f.y, f.w, f.h, -dw * 0.5, -dh * 0.5, dw, dh);
    } else {
      ctx.drawImage(atlas.img, f.x, f.y, f.w, f.h, -dw * 0.5, -dh * 0.5, dw, dh);
    }
    ctx.restore();
    return true;
  }

  // ---- Codename Engine XML Character & Chart Parsers ----
  function parseFrameIndices(value) {
    const result = [];
    for (const part of String(value || '').split(',')) {
      const range = part.trim().match(/^(\d+)\s*\.\.\s*(\d+)$/);
      if (range) {
        const start = Number(range[1]), end = Number(range[2]);
        if (end < start || end - start > 100000) continue;
        for (let i = start; i <= end; i++) result.push(i);
      } else if (/^\d+$/.test(part.trim())) result.push(Number(part.trim()));
    }
    return result;
  }

  function parseCodenameCharacterXml(xmlText, fallbackName = 'character') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    const el = doc.querySelector('character');
    if (!el) return null;

    const anims = Array.from(el.querySelectorAll('anim')).map((a) => ({
      anim: a.getAttribute('name') || '',
      name: a.getAttribute('anim') || '',
      fps: Number(a.getAttribute('fps')) || 24,
      loop: a.getAttribute('loop') === 'true',
      offsets: [Number(a.getAttribute('x')) || 0, Number(a.getAttribute('y')) || 0],
      indices: parseFrameIndices(a.getAttribute('indices')),
    }));

    const colorAttr = el.getAttribute('color');
    let healthbarColors = null;
    if (colorAttr && /^#?[0-9a-f]{6}$/i.test(colorAttr)) {
      const h = colorAttr.replace('#', '');
      healthbarColors = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }

    return {
      animations: anims,
      image: `characters/${el.getAttribute('sprite') || fallbackName}`,
      position: [Number(el.getAttribute('x')) || 0, Number(el.getAttribute('y')) || 0],
      camera_position: [Number(el.getAttribute('camx')) || 0, Number(el.getAttribute('camy')) || 0],
      flip_y: el.getAttribute('flipY') === 'true',
      scale: Number(el.getAttribute('scale')) || 1.0,
      flip_x: el.getAttribute('flipX') === 'true',
      healthicon: el.getAttribute('icon') || fallbackName,
      healthbar_colors: healthbarColors,
      sing_duration: Number(el.getAttribute('holdTime')) || 4.0,
      no_antialiasing: el.getAttribute('antialiasing') === 'false',
      applyStageMatrix: el.getAttribute('applyStageMatrix') === 'true',
    };
  }

  function parseCodenameChart(json, meta = null, fallbackName = 'CODENAME SONG') {
    const title = String(meta?.displayName || fallbackName).toUpperCase();
    const bpm = Number(meta?.bpm || json.bpm) || 120;
    const speed = Number(json.scrollSpeed) || 2.2;
    const noteTypes = Array.isArray(json.noteTypes) ? json.noteTypes : [];
    const strumLines = Array.isArray(json.strumLines) ? json.strumLines : [];

    let player1 = null;
    let player2 = null;
    let gfVersion = 'none';
    const extraCharacters = [];
    const notes = [];
    let maxMs = 20000;

    const primaryLines = {};
    strumLines.forEach((sl, lineIndex) => {
      const pos = String(sl.position || '').toLowerCase();
      const type = Number(sl.type);
      const characters = Array.isArray(sl.characters) ? sl.characters.filter(Boolean).map(String) : [];
      const charName = characters[0] || null;

      let side = 'opp';
      let isGf = false;
      if (pos === 'boyfriend' || type === 1) {
        side = 'player';
        if (charName && !player1) player1 = charName;
      } else if (pos === 'girlfriend' || type === 2) {
        side = 'gf';
        isGf = true;
        if (charName && gfVersion === 'none') gfVersion = charName;
      } else {
        side = 'opp';
        // Keep the PRIMARY opponent strumline (first dad), record any secondary characters!
        if (charName && !player2) player2 = charName;
      }
      if (charName && primaryLines[side] == null) primaryLines[side] = lineIndex;
      const primary = side === 'player' ? player1 : side === 'gf' ? gfVersion : player2;
      // Keep every character on a strumline, including background performers.
      for (const name of characters) {
        if (name === primary && primaryLines[side] === lineIndex) continue;
        if (!extraCharacters.some(e => e.name === name && e.lineIndex === lineIndex)) {
          extraCharacters.push({ name, side, lineIndex });
        }
      }

      const arr = Array.isArray(sl.notes) ? sl.notes : [];
      arr.forEach((n) => {
        const time = Number(n.time);
        const lane = Number(n.id);
        const sustain = Number(n.sLen) || 0;
        const typeIdx = Number(n.type) || 0;
        const rawType = typeIdx > 0 && noteTypes[typeIdx - 1] ? String(noteTypes[typeIdx - 1]) : '';
        const lowType = rawType.toLowerCase();
        if (!Number.isFinite(time) || !Number.isInteger(lane) || lane < 0 || lane > 3) return;

        let noteType = 'normal';
        let noAnim = false;
        let altAnim = false;
        if (lowType.includes('hurt') || lowType.includes('mine') || lowType.includes('hazard')) noteType = 'mine';
        else if (lowType.includes('gold') || lowType.includes('fever')) noteType = 'gold';
        else if (lowType.includes('no anim')) noAnim = true;
        else if (lowType.includes('alt')) altAnim = true;

        notes.push({
          time: Math.round(time),
          lane,
          lineIndex,
          side: isGf ? 'opp' : side,
          sustain: Math.round(sustain),
          noteType,
          fnfNoteType: rawType,
          altAnim,
          gfNote: isGf,
          noAnim,
          pitch: null,
          hit: false,
          missed: false,
          sustainHeld: false,
          sustainComplete: false,
        });
        maxMs = Math.max(maxMs, time + sustain + 1500);
      });
    });

    notes.sort((a, b) => a.time - b.time);

    // Map common Codename Engine events into PsychEngine events
    const events = [];
    const sectionFocus = [];
    const rawEvents = Array.isArray(json.events) ? json.events : [];
    const tempoEvents = rawEvents.filter(e => e.name === 'BPM Change' && Number(e.params?.[0]) >= 40 && Number(e.params?.[0]) <= 300)
      .slice().sort((a, b) => Number(a.time) - Number(b.time));
    const bpmAt = time => {
      let value = bpm;
      for (const change of tempoEvents) {
        if (Number(change.time) > time) break;
        value = Number(change.params[0]);
      }
      return value;
    };
    rawEvents.forEach((ev) => {
      const firstEvent = events.length;
      const time = Math.round(Number(ev.time) || 0);
      const eventBpm = bpmAt(Number(ev.time) || 0);
      const name = String(ev.name || '');
      const params = Array.isArray(ev.params) ? ev.params : [];
      if (name === 'Camera Movement') {
        const target = Number(params[0]);
        sectionFocus.push({
          startMs: time,
          endMs: 99999999,
          mustHit: target === 1,
          gfSection: target === 2,
        });
        events.push({
          time,
          name: 'Codename Camera Movement',
          value1: String(target),
          value2: JSON.stringify({
            snap: params[1] === false,
            steps: Number(params[2]) || 4,
            ease: String(params[3] || 'CLASSIC'),
            dir: String(params[4] || 'In'),
            offsetX: Number(params[5]) || 0,
            offsetY: Number(params[6]) || 0,
            zoomOffset: params[7] == null ? 0 : Number(params[7]) || 0,
          }),
          fired: false,
        });
      } else if (name === 'Camera Zoom') {
        const shouldTween = params[0] === true || params[0] === 'true' || params[0] === 1;
        const targetZoom = Number(params[1]);
        const targetCam = String(params[2] || 'camGame');
        const steps = Number(params[3]) || 0;
        const easeBase = String(params[4] || 'linear').toLowerCase();
        const easeDir = String(params[5] || '').toLowerCase();
        const stepSec = 60 / Math.max(40, eventBpm) / 4;
        const durSec = shouldTween ? Math.max(0, steps * stepSec) : 0;
        const ease = easeBase === 'linear' ? 'linear' : (easeBase.includes('smooth') ? 'sineinout' : (easeBase + easeDir));
        if (Number.isFinite(targetZoom) && targetZoom > 0.05 && targetCam.toLowerCase().includes('game')) {
          events.push({
            time,
            name: 'Codename Change Stage Zoom',
            value1: String(targetZoom),
            value2: JSON.stringify({
              affectDefault: true,
              affectBf: true,
              affectDad: true,
              affectGf: true,
              shouldTween,
              durSec,
              ease,
            }),
            fired: false,
          });
        }
      } else if (name === 'Scroll Speed Change') {
        const mul = Number(params[1]);
        if (Number.isFinite(mul) && mul > 0.2 && mul <= 5.0) {
          events.push({ time, name: 'Change Scroll Speed', value1: String(mul / Math.max(0.5, speed)), value2: '', fired: false });
        }
      } else if (name === 'Change Stage Zoom') {
        const targetZoom = Number(params[5]);
        const steps = Number(params[6]) || 0;
        const shouldTween = params[4] === true || params[4] === 'true' || params[4] === 1;
        const easeBase = String(params[7] || 'linear').toLowerCase();
        const easeDir = String(params[8] || '').toLowerCase();
        const stepSec = 60 / Math.max(40, eventBpm) / 4;
        const durSec = shouldTween ? Math.max(0, steps * stepSec) : 0;
        const ease = easeBase === 'linear' ? 'linear' : (easeBase.includes('smooth') ? 'sineinout' : (easeBase + easeDir));
        if (Number.isFinite(targetZoom) && targetZoom > 0.05) {
          events.push({
            time,
            name: 'Codename Change Stage Zoom',
            value1: String(targetZoom),
            value2: JSON.stringify({
              affectDefault: Boolean(params[0]),
              affectBf: Boolean(params[1]),
              affectDad: Boolean(params[2]),
              affectGf: Boolean(params[3]),
              shouldTween,
              durSec,
              ease,
            }),
            fired: false,
          });
        }
      } else if (name === 'Add Camera Zoom') {
        const z = Number(params[0]);
        if (Number.isFinite(z)) {
          const hud = String(params[1] || '').toLowerCase().includes('hud');
          events.push({ time, name: 'Add Camera Zoom', value1: hud ? '0' : String(z), value2: hud ? String(z) : '0', fired: false });
        }
      } else if (name === 'Camera Flash') {
        const color = (Number(params[1] ?? -1) >>> 0) & 0xffffff;
        const duration = Math.max(0.01, (Number(params[2]) || 4) * 60 / Math.max(40, eventBpm) / 4);
        events.push({ time, name: 'Camera Flash', value1: String(duration),
          value2: '#' + color.toString(16).padStart(6, '0'), fired: false });
      } else if (name === 'Saturation Effect') {
        const shouldTween = params[0] === true || params[0] === 'true' || params[0] === 1;
        const val = Number(params[1]);
        const steps = Number(params[2]) || 0;
        const stepSec = 60 / Math.max(40, eventBpm) / 4;
        if (Number.isFinite(val)) {
          events.push({ time, name: 'Codename FX', value1: 'saturation', value2: JSON.stringify({ value: val, durSec: shouldTween ? steps * stepSec : 0 }), fired: false });
        }
      } else if (name === 'Contrast Effect') {
        const shouldTween = params[0] === true || params[0] === 'true' || params[0] === 1;
        const val = Number(params[1]);
        const steps = Number(params[2]) || 0;
        const stepSec = 60 / Math.max(40, eventBpm) / 4;
        if (Number.isFinite(val)) {
          events.push({ time, name: 'Codename FX', value1: 'contrast', value2: JSON.stringify({ value: val, durSec: shouldTween ? steps * stepSec : 0 }), fired: false });
        }
      } else if (name === 'Bloom Effect') {
        const shouldTween = params[0] === true || params[0] === 'true' || params[0] === 1;
        const val = Number(params[1]);
        const steps = Number(params[2]) || 0;
        const stepSec = 60 / Math.max(40, eventBpm) / 4;
        if (Number.isFinite(val)) {
          events.push({ time, name: 'Codename FX', value1: 'bloom', value2: JSON.stringify({ value: val, durSec: shouldTween ? steps * stepSec : 0 }), fired: false });
        }
      } else if (name === 'Cinematic Bars') {
        const shouldTween = params[0] === true || params[0] === 'true' || params[0] === 1;
        const ratio = Math.max(0, Math.min(1, Number(params[1]) || 0));
        const steps = Number(params[2]) || 0;
        const stepSec = 60 / Math.max(40, eventBpm) / 4;
        events.push({ time, name: 'Codename FX', value1: 'bars', value2: JSON.stringify({ value: ratio, durSec: shouldTween ? steps * stepSec : 0 }), fired: false });
      } else if (name === 'BPM Change') {
        const b = Number(params[0]);
        if (b >= 40 && b <= 300) {
          events.push({ time, name: 'Change BPM', value1: String(b), value2: '', fired: false });
        }
      }
      // Retain original event data for HScript callbacks, including custom events.
      if (events.length === firstEvent) {
        events.push({ time, name: 'Codename Custom Event', value1: name, value2: '', fired: false });
      }
      for (let i = firstEvent; i < events.length; i++) {
        events[i].codenameEvent = { name, params: params.slice(), time };
      }
    });

    // Close sectionFocus endMs ranges
    sectionFocus.sort((a, b) => a.startMs - b.startMs);
    for (let i = 0; i < sectionFocus.length - 1; i++) {
      sectionFocus[i].endMs = sectionFocus[i + 1].startMs;
    }

    return {
      title,
      bpm,
      speed,
      stage: String(json.stage || 'stage'),
      arrowSkin: '',
      splashSkin: '',
      needsVoices: meta?.needsVoices !== false,
      player1: player1 || 'bf',
      player2: player2 || 'dad',
      gfVersion,
      extraCharacters,
      primaryLines,
      notes,
      events,
      sections: [],
      bpmChanges: [{ time: 0, bpm }, ...tempoEvents.map(e => ({ time: Number(e.time) || 0, bpm: Number(e.params[0]) }))],
      sectionFocus,
      durationMs: Math.round(maxMs),
    };
  }

  window.FangFnf = {
    parseFrameIndices,
    parseSparrowAtlas,
    parseNoteAtlas,
    drawNoteAtlasFrame,
    createSpriteController,
    loadImageFromFile,
    loadCharacterFromFiles,
    classifyFnfBundle,
    parsePsychChartFull,
    parseCodenameCharacterXml,
    parseCodenameChart,
  };
})();
