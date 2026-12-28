/* FANG & FUNK — Full Animated FlxAnimate (Adobe Animate) Limb Compositor
 * Supports BOTH unminified (ANIMATION / SYMBOL_DICTIONARY / TIMELINE / LAYERS / Matrix)
 * AND minified (AN / SD / TL / L / FR / E / ASI / SI / M3D) Adobe Animate JSON bundles.
 * Recursively flattens hierarchical symbol timelines into 2D affine-transformed
 * spritemap draw lists for both WebGL (hardware-accelerated) and Canvas 2D fallback.
 */
(function () {
  'use strict';

  function parseSpritemapJson(jsonObj) {
    const map = {};
    const list = jsonObj?.ATLAS?.SPRITES;
    if (!Array.isArray(list)) return map;
    for (const item of list) {
      const s = item?.SPRITE;
      if (!s || !s.name) continue;
      map[String(s.name)] = {
        x: Number(s.x) || 0,
        y: Number(s.y) || 0,
        w: Number(s.w) || 0,
        h: Number(s.h) || 0,
        rotated: Boolean(s.rotated),
      };
    }
    return map;
  }

  function toMat2D(raw) {
    if (!raw) return [1, 0, 0, 1, 0, 0];
    if (Array.isArray(raw)) {
      if (raw.length === 6) return [Number(raw[0]) || 0, Number(raw[1]) || 0, Number(raw[2]) || 0, Number(raw[3]) || 0, Number(raw[4]) || 0, Number(raw[5]) || 0];
      if (raw.length === 16) return [Number(raw[0]) || 0, Number(raw[1]) || 0, Number(raw[4]) || 0, Number(raw[5]) || 0, Number(raw[12]) || 0, Number(raw[13]) || 0];
    }
    if (typeof raw === 'object') {
      return [
        Number(raw.m00 ?? 1), Number(raw.m01 ?? 0),
        Number(raw.m10 ?? 0), Number(raw.m11 ?? 1),
        Number(raw.m30 ?? 0), Number(raw.m31 ?? 0),
      ];
    }
    return [1, 0, 0, 1, 0, 0];
  }

  function matMul(a, b) {
    return [
      a[0] * b[0] + a[2] * b[1],
      a[1] * b[0] + a[3] * b[1],
      a[0] * b[2] + a[2] * b[3],
      a[1] * b[2] + a[3] * b[3],
      a[0] * b[4] + a[2] * b[5] + a[4],
      a[1] * b[4] + a[3] * b[5] + a[5],
    ];
  }

  function getLayers(tl) {
    return tl?.LAYERS || tl?.L || [];
  }

  function getFrames(layer) {
    return layer?.Frames || layer?.FR || [];
  }

  function frameStart(f) {
    return Number(f?.index ?? f?.I ?? 0);
  }

  function frameDur(f) {
    return Math.max(1, Number(f?.duration ?? f?.DU ?? 1));
  }

  function getElements(f) {
    return f?.elements || f?.E || [];
  }

  function timelineLength(tl) {
    let maxLen = 1;
    for (const layer of getLayers(tl)) {
      for (const f of getFrames(layer)) {
        const end = frameStart(f) + frameDur(f);
        if (end > maxLen) maxLen = end;
      }
    }
    return maxLen;
  }

  function findActiveFrame(frames, frameNum) {
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      const st = frameStart(f);
      const du = frameDur(f);
      if (frameNum >= st && frameNum < st + du) return { frame: f, offset: frameNum - st };
    }
    return null;
  }

  function resolveSymbolMap(animationJson) {
    const map = new Map();
    const syms = animationJson?.SYMBOL_DICTIONARY?.Symbols || animationJson?.SD?.S || [];
    for (const s of syms) {
      const name = s?.SYMBOL_name || s?.SN;
      const tl = s?.TIMELINE || s?.TL;
      if (name && tl) {
        map.set(String(name), { name: String(name), tl, len: timelineLength(tl) });
      }
    }
    return map;
  }

  function collectTimelinePieces(tl, frameNum, parentMat, symbolMap, spritemap, out, depth) {
    if (!tl || depth > 12) return;
    const layers = getLayers(tl);
    // Adobe Animate stores layers top-to-bottom (index 0 = front-most), so draw in reverse!
    for (let li = layers.length - 1; li >= 0; li--) {
      const frames = getFrames(layers[li]);
      const active = findActiveFrame(frames, frameNum);
      if (!active) continue;
      const elems = getElements(active.frame);
      for (let ei = 0; ei < elems.length; ei++) {
        const el = elems[ei];
        const asi = el?.ATLAS_SPRITE_instance || el?.ASI;
        if (asi) {
          const sp = spritemap[String(asi.name ?? asi.N ?? '')];
          if (!sp) continue;
          const m = toMat2D(asi.Matrix || asi.M3D);
          out.push({ sprite: sp, mat: matMul(parentMat, m) });
          continue;
        }
        const si = el?.SYMBOL_Instance || el?.SI;
        if (si) {
          const sName = String(si.SYMBOL_name ?? si.SN ?? '');
          const sym = symbolMap.get(sName);
          if (!sym) continue;
          const m = toMat2D(si.Matrix || si.M3D);
          const first = Number(si.firstFrame ?? si.FF ?? 0);
          const loopMode = String(si.loop ?? si.LP ?? 'loop').toLowerCase();
          let childFrame = first;
          if (loopMode === 'loop' || loopMode === 'lp') {
            childFrame = (first + active.offset) % sym.len;
          } else if (loopMode === 'playonce' || loopMode === 'po') {
            childFrame = Math.min(sym.len - 1, first + active.offset);
          } else {
            // singleframe / SF
            childFrame = Math.max(0, Math.min(sym.len - 1, first));
          }
          collectTimelinePieces(sym.tl, childFrame, matMul(parentMat, m), symbolMap, spritemap, out, depth + 1);
        }
      }
    }
  }

  function computeBounds(pieces) {
    if (!pieces.length) return { minX: 0, minY: 0, maxX: 256, maxY: 256 };
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of pieces) {
      const m = p.mat;
      const w = p.sprite.w;
      const h = p.sprite.h;
      const corners = [
        [0, 0], [w, 0], [0, h], [w, h],
      ];
      for (const [cx, cy] of corners) {
        const px = m[0] * cx + m[2] * cy + m[4];
        const py = m[1] * cx + m[3] * cy + m[5];
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
      }
    }
    return { minX, minY, maxX, maxY };
  }

  function parseFlxAnimateAtlas(animationJson, spritemapJson, img, charDef = null) {
    const spritemap = parseSpritemapJson(spritemapJson);
    if (!Object.keys(spritemap).length || !img || !animationJson) return null;

    const symbolMap = resolveSymbolMap(animationJson);
    const mainTl = animationJson?.ANIMATION?.TIMELINE || animationJson?.AN?.TL || null;
    const defaultFps = Number(animationJson?.metadata?.framerate ?? animationJson?.MD?.FRT ?? 24) || 24;

    const matchSymbol = (query) => {
      if (!query) return null;
      if (symbolMap.has(query)) return symbolMap.get(query);
      const low = query.toLowerCase();
      for (const [k, v] of symbolMap.entries()) {
        if (k.toLowerCase() === low) return v;
      }
      for (const [k, v] of symbolMap.entries()) {
        if (k.toLowerCase().includes(low)) return v;
      }
      return null;
    };

    const animations = {};
    const charAnims = Array.isArray(charDef?.animations) ? charDef.animations : [];

    for (const a of charAnims) {
      const key = String(a.anim || '').trim();
      const targetName = String(a.name || '').trim();
      if (!key) continue;
      const sym = matchSymbol(targetName);
      if (!sym) continue;
      const frames = [];
      const requested = Array.isArray(a.indices) && a.indices.length
        ? a.indices.map(Number).filter(fi => Number.isInteger(fi) && fi >= 0 && fi < sym.len)
        : Array.from({ length: sym.len }, (_, fi) => fi);
      for (const fi of requested) {
        frames.push({ symName: sym.name, tl: sym.tl, frameNum: fi, w: 256, h: 256, x: 0, y: 0, frameX: 0, frameY: 0, rotated: false });
      }
      if (!frames.length) continue;
      animations[key] = {
        frames,
        fps: Number(a.fps) || defaultFps,
        loop: Boolean(a.loop),
        offsets: Array.isArray(a.offsets) ? [Number(a.offsets[0]) || 0, Number(a.offsets[1]) || 0] : [0, 0],
        isTimelineAnim: true,
        timeline: sym.tl,
        length: frames.length,
      };
    }

    if (!animations.idle && mainTl) {
      const mainLen = timelineLength(mainTl);
      const frames = [];
      for (let fi = 0; fi < mainLen; fi++) {
        frames.push({ tl: mainTl, frameNum: fi, w: 256, h: 256, x: 0, y: 0, frameX: 0, frameY: 0, rotated: false });
      }
      animations.idle = {
        frames,
        fps: defaultFps,
        loop: false,
        offsets: [0, 0],
        isTimelineAnim: true,
        timeline: mainTl,
        length: mainLen,
      };
    }

    // Extract per-symbol matrix from main timeline when applyStageMatrix is enabled
    const mainSymMatrices = new Map();
    if (mainTl) {
      for (const layer of getLayers(mainTl)) {
        for (const f of getFrames(layer)) {
          for (const el of getElements(f)) {
            const si = el?.SYMBOL_Instance || el?.SI;
            if (si) {
              const sName = String(si.SYMBOL_name ?? si.SN ?? '');
              if (sName && !mainSymMatrices.has(sName)) {
                mainSymMatrices.set(sName, toMat2D(si.Matrix || si.M3D));
              }
            }
          }
        }
      }
    }

    // Compute accurate character bounds from idle frame 0 using exact anchor shift
    const sampleAnim = animations.idle || Object.values(animations)[0];
    let refW = 360;
    let refH = 420;
    let originShiftX = 0;
    let originShiftY = 0;
    if (sampleAnim && sampleAnim.timeline) {
      const samplePieces = [];
      const baseMat = (charDef?.applyStageMatrix && sampleAnim.frames?.[0]?.symName && mainSymMatrices.get(sampleAnim.frames[0].symName))
        ? mainSymMatrices.get(sampleAnim.frames[0].symName)
        : [1, 0, 0, 1, 0, 0];
      collectTimelinePieces(sampleAnim.timeline, 0, baseMat, symbolMap, spritemap, samplePieces, 0);
      const b = computeBounds(samplePieces);
      refW = Math.max(80, b.maxX - b.minX);
      refH = Math.max(80, b.maxY - b.minY);
      // Anchor feet/origin consistently across ALL animations using idle's reference frame
      originShiftX = -b.minX;
      originShiftY = -b.minY;
    }

    const pieceCache = new Map();
    const getFramePieces = (animKey, frameIdx) => {
      const entry = animations[animKey] || animations.idle;
      if (!entry || !entry.timeline) return [];
      const frameSlot = Math.max(0, Math.min(entry.frames.length - 1, frameIdx | 0));
      const fIdx = entry.frames[frameSlot]?.frameNum ?? frameSlot;
      const ck = `${animKey}:${frameSlot}`;
      if (pieceCache.has(ck)) return pieceCache.get(ck);
      const pieces = [];
      const symName = entry.frames?.[0]?.symName;
      const stageMat = (charDef?.applyStageMatrix && symName && mainSymMatrices.get(symName))
        ? mainSymMatrices.get(symName)
        : [1, 0, 0, 1, 0, 0];
      const rootMat = matMul([1, 0, 0, 1, originShiftX, originShiftY], stageMat);
      collectTimelinePieces(entry.timeline, fIdx, rootMat, symbolMap, spritemap, pieces, 0);
      pieceCache.set(ck, pieces);
      return pieces;
    };

    return {
      img,
      animations,
      refWidth: refW,
      refHeight: refH,
      scale: Number(charDef?.scale) || 1.0,
      flipX: Boolean(charDef?.flip_x),
      flipY: Boolean(charDef?.flip_y),
      position: Array.isArray(charDef?.position) ? [Number(charDef.position[0]) || 0, Number(charDef.position[1]) || 0] : [0, 0],
      cameraPosition: Array.isArray(charDef?.camera_position) ? [Number(charDef.camera_position[0]) || 0, Number(charDef.camera_position[1]) || 0] : [0, 0],
      singDuration: Number(charDef?.sing_duration) || 4,
      healthBarColor: Array.isArray(charDef?.healthbar_colors) && charDef.healthbar_colors.length >= 3
        ? `rgb(${charDef.healthbar_colors.slice(0, 3).map(Number).join(', ')})` : null,
      noAntialiasing: Boolean(charDef?.no_antialiasing),
      isFlxAnimate: true,
      getFramePieces,
      symbolCount: symbolMap.size,
      spriteCount: Object.keys(spritemap).length,
    };
  }

  window.FangFlxAnimate = {
    parseSpritemapJson,
    parseFlxAnimateAtlas,
    collectTimelinePieces,
    toMat2D,
    matMul,
  };
})();
