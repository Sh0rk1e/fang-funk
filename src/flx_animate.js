/* FANG & FUNK — FlxAnimate (Adobe Animate) Texture Atlas Parser
 * Reads spritemap1.json + Animation.json bundles into a unified atlas format
 * compatible with FangFnf.createSpriteController.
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

  function parseFlxAnimateAtlas(animationJson, spritemapJson, img, charDef = null) {
    const sprites = parseSpritemapJson(spritemapJson);
    const frameKeys = Object.keys(sprites);
    if (!frameKeys.length || !img) return null;

    // Extract symbol frame rects into a Sparrow-like frames array
    const allFrames = frameKeys.map((k) => {
      const s = sprites[k];
      return {
        name: k,
        x: s.x,
        y: s.y,
        w: s.w,
        h: s.h,
        frameX: 0,
        frameY: 0,
        frameW: s.w,
        frameH: s.h,
        rotated: s.rotated,
      };
    });

    const animations = {};
    const charAnims = Array.isArray(charDef?.animations) ? charDef.animations : [];
    for (const a of charAnims) {
      const key = String(a.anim || '').trim();
      const prefix = String(a.name || '').toLowerCase();
      if (!key) continue;
      const matched = allFrames.filter((f) => f.name.toLowerCase().includes(prefix));
      const frames = matched.length ? matched : [allFrames[0]];
      animations[key] = {
        frames,
        fps: Number(a.fps) || 24,
        loop: Boolean(a.loop),
        offsets: Array.isArray(a.offsets) ? [Number(a.offsets[0]) || 0, Number(a.offsets[1]) || 0] : [0, 0],
      };
    }

    if (!animations.idle) {
      animations.idle = {
        frames: allFrames.slice(0, Math.min(allFrames.length, 14)),
        fps: 24,
        loop: false,
        offsets: [0, 0],
      };
    }

    const refW = Math.max(64, allFrames[0].w);
    const refH = Math.max(64, allFrames[0].h);
    return {
      img,
      animations,
      refWidth: refW,
      refHeight: refH,
      scale: Number(charDef?.scale) || 1.0,
      flipX: Boolean(charDef?.flip_x),
      position: Array.isArray(charDef?.position) ? [Number(charDef.position[0]) || 0, Number(charDef.position[1]) || 0] : [0, 0],
      cameraPosition: Array.isArray(charDef?.camera_position) ? [Number(charDef.camera_position[0]) || 0, Number(charDef.camera_position[1]) || 0] : [0, 0],
      noAntialiasing: Boolean(charDef?.no_antialiasing),
      isFlxAnimate: true,
    };
  }

  window.FangFlxAnimate = {
    parseSpritemapJson,
    parseFlxAnimateAtlas,
  };
})();
