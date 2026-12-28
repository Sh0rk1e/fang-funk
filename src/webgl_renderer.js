/* FANG & FUNK — Full GPU WebGL Sprite Renderer + FBO Post-Processing
 * Replaces CPU 2D Canvas world-stage drawImage & offscreen tintCanvas blitting
 * with hardware-accelerated WebGL textured quads:
 *   - Cached GPU textures (weak-keyed by Image / ImageBitmap) with mip-free linear/nearest
 *   - Per-sprite 2D affine matrix (translation, rotation, scale, flip, skew, pivot)
 *   - Exact Sparrow sub-texture UVs + rotated packed frames (-90° CW in atlas)
 *   - Hardware tint multiplication (color * texture) — zero CPU tintCanvas copies
 *   - Blend modes (normal, add/lighter, screen, multiply, overlay approx)
 *   - Render-to-texture FBO + GLSL post-FX pass (saturation, contrast, bloom, warp, radial, heatwave)
 */
(function () {
  'use strict';

  const SPRITE_VERT = `
    attribute vec2 a_pos;
    attribute vec2 a_uv;
    uniform vec2 u_res;
    varying vec2 v_uv;
    void main() {
      vec2 clip = (a_pos / u_res) * 2.0 - 1.0;
      clip.y = -clip.y;
      v_uv = a_uv;
      gl_Position = vec4(clip, 0.0, 1.0);
    }
  `;

  const SPRITE_FRAG = `
    precision mediump float;
    uniform sampler2D u_tex;
    uniform vec4 u_tint;
    varying vec2 v_uv;
    void main() {
      vec4 c = texture2D(u_tex, v_uv);
      gl_FragColor = vec4(c.rgb * u_tint.rgb, c.a * u_tint.a);
    }
  `;

  const POST_VERT = `
    attribute vec2 a_pos;
    varying vec2 v_uv;
    void main() {
      v_uv = a_pos * 0.5 + 0.5;
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }
  `;

  const POST_FRAG = `
    precision mediump float;
    uniform sampler2D u_tex;
    uniform vec2 u_res;
    uniform float u_time;
    uniform float u_saturation;
    uniform float u_contrast;
    uniform float u_bloom;
    uniform float u_warp;
    uniform float u_radial;
    uniform float u_heatwave;
    varying vec2 v_uv;

    vec2 applyWarp(vec2 uv, float amt) {
      if (abs(amt) < 0.001) return uv;
      vec2 c = uv - 0.5;
      c *= 1.0 + amt * dot(c, c) * 0.28;
      return c + 0.5;
    }

    vec3 applySatCon(vec3 col, float sat, float con) {
      float lum = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(lum), col, sat);
      return (col - 0.5) * con + 0.5;
    }

    void main() {
      vec2 uv = v_uv;
      if (abs(u_heatwave) > 0.001) {
        uv.x += sin(uv.y * 28.0 + u_time * 4.2) * u_heatwave * 0.025;
        uv.y += cos(uv.x * 18.0 + u_time * 3.1) * u_heatwave * 0.012;
      }
      uv = clamp(applyWarp(uv, u_warp), 0.001, 0.999);
      vec3 col = texture2D(u_tex, uv).rgb;

      if (u_radial > 0.002) {
        vec2 dir = (uv - 0.5) * u_radial * 0.6;
        vec3 acc = col * 0.36;
        acc += texture2D(u_tex, clamp(uv - dir * 0.5, 0.001, 0.999)).rgb * 0.24;
        acc += texture2D(u_tex, clamp(uv - dir * 1.0, 0.001, 0.999)).rgb * 0.16;
        acc += texture2D(u_tex, clamp(uv - dir * 1.5, 0.001, 0.999)).rgb * 0.14;
        acc += texture2D(u_tex, clamp(uv - dir * 2.0, 0.001, 0.999)).rgb * 0.10;
        col = acc;
      }

      if (u_bloom > 0.05) {
        vec2 px = (1.0 / max(u_res, vec2(1.0))) * (2.0 + u_bloom * 1.4);
        vec3 b = (
          texture2D(u_tex, clamp(uv + vec2( px.x,  0.0), 0.001, 0.999)).rgb +
          texture2D(u_tex, clamp(uv + vec2(-px.x,  0.0), 0.001, 0.999)).rgb +
          texture2D(u_tex, clamp(uv + vec2( 0.0,  px.y), 0.001, 0.999)).rgb +
          texture2D(u_tex, clamp(uv + vec2( 0.0, -px.y), 0.001, 0.999)).rgb +
          texture2D(u_tex, clamp(uv + vec2( px.x,  px.y), 0.001, 0.999)).rgb +
          texture2D(u_tex, clamp(uv + vec2(-px.x,  px.y), 0.001, 0.999)).rgb +
          texture2D(u_tex, clamp(uv + vec2( px.x, -px.y), 0.001, 0.999)).rgb +
          texture2D(u_tex, clamp(uv + vec2(-px.x, -px.y), 0.001, 0.999)).rgb
        ) * 0.125;
        col += max(b - vec3(0.45), vec3(0.0)) * min(1.2, u_bloom * 0.18);
      }

      col = applySatCon(col, max(0.0, u_saturation), max(0.2, u_contrast));
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `;

  function compileShader(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.warn('[WebGLSprite shader]', gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function linkProgram(gl, vsSrc, fsSrc) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return null;
    }
    const p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    gl.detachShader(p, vs);
    gl.detachShader(p, fs);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      console.warn('[WebGLSprite link]', gl.getProgramInfoLog(p));
      gl.deleteProgram(p);
      return null;
    }
    return p;
  }

  function parseHexRgb(hex) {
    if (!hex || typeof hex !== 'string') return [1, 1, 1];
    const clean = hex.replace('#', '');
    if (clean.length === 6) {
      return [
        parseInt(clean.slice(0, 2), 16) / 255,
        parseInt(clean.slice(2, 4), 16) / 255,
        parseInt(clean.slice(4, 6), 16) / 255,
      ];
    }
    return [1, 1, 1];
  }

  class WebGLSpriteRenderer {
    constructor(hudCanvas) {
      this.hudCanvas = hudCanvas;
      this.canvas = document.createElement('canvas');
      this.canvas.className = 'webgl-world-canvas';
      this.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:0;display:none;';
      this.ready = false;
      this.active = false;
      this.texCache = new WeakMap();
      this.quadVerts = new Float32Array(16); // 4 vertices * (x, y, u, v)
      this.width = 0;
      this.height = 0;
      this.fbo = null;
      this.fboTex = null;
      this.fbo2 = null;
      this.fboTex2 = null;
      this.fboW = 0;
      this.fboH = 0;
      this.customShaders = [];
      this.shadedTextures = new WeakMap();
      this.shaderTargets = new Set();
      this.shaderPrograms = new Set();
      this.frameSerial = 0;
      this.cameras = new Map();
      this.currentBlend = null;

      try {
        const gl = this.canvas.getContext('webgl', {
          alpha: false,
          antialias: false,
          premultipliedAlpha: false,
          preserveDrawingBuffer: false,
        }) || this.canvas.getContext('experimental-webgl', { alpha: false });
        if (!gl) return;

        const spriteProg = linkProgram(gl, SPRITE_VERT, SPRITE_FRAG);
        const postProg = linkProgram(gl, POST_VERT, POST_FRAG);
        if (!spriteProg || !postProg) return;

        this.gl = gl;
        this.spriteProg = spriteProg;
        this.postProg = postProg;

        this.quadBuf = gl.createBuffer();
        this.postBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, this.postBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

        this.sLoc = {
          pos: gl.getAttribLocation(spriteProg, 'a_pos'),
          uv: gl.getAttribLocation(spriteProg, 'a_uv'),
          res: gl.getUniformLocation(spriteProg, 'u_res'),
          tint: gl.getUniformLocation(spriteProg, 'u_tint'),
          tex: gl.getUniformLocation(spriteProg, 'u_tex'),
        };
        this.pLoc = {
          pos: gl.getAttribLocation(postProg, 'a_pos'),
          res: gl.getUniformLocation(postProg, 'u_res'),
          time: gl.getUniformLocation(postProg, 'u_time'),
          sat: gl.getUniformLocation(postProg, 'u_saturation'),
          con: gl.getUniformLocation(postProg, 'u_contrast'),
          bloom: gl.getUniformLocation(postProg, 'u_bloom'),
          warp: gl.getUniformLocation(postProg, 'u_warp'),
          radial: gl.getUniformLocation(postProg, 'u_radial'),
          heatwave: gl.getUniformLocation(postProg, 'u_heatwave'),
        };

        this.maxTexSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;

        // Place behind the 2D HUD canvas
        if (hudCanvas.parentElement) {
          hudCanvas.parentElement.insertBefore(this.canvas, hudCanvas);
          hudCanvas.style.position = 'relative';
          hudCanvas.style.zIndex = '1';
        }
        this.ready = true;
      } catch (e) {
        console.warn('[WebGLSprite init]', e?.message || e);
      }
    }

    _ensureFbo(w, h) {
      if (this.fbo && this.fbo2 && this.fboW === w && this.fboH === h) return;
      const gl = this.gl;
      const makeTarget = (existingFbo, existingTex) => {
        const fbo = existingFbo || gl.createFramebuffer();
        const tex = existingTex || gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        return [fbo, tex];
      };
      [this.fbo, this.fboTex] = makeTarget(this.fbo, this.fboTex);
      [this.fbo2, this.fboTex2] = makeTarget(this.fbo2, this.fboTex2);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.fboW = w;
      this.fboH = h;
    }

    registerCustomShader(rawFragSource, label = 'custom', cameraShader = true) {
      if (!this.ready || !window.FangShaderLoader || !rawFragSource) return null;
      const compiled = window.FangShaderLoader.compileCustomShader(this.gl, rawFragSource, label);
      if (compiled) {
        this.shaderPrograms.add(compiled.prog);
        if (cameraShader) this.customShaders.push(compiled);
      }
      return compiled;
    }

    clearCustomShaders() {
      for (const target of this.shaderTargets) {
        this.gl.deleteFramebuffer(target.fbo);
        this.gl.deleteTexture(target.tex);
      }
      for (const prog of this.shaderPrograms) this.gl.deleteProgram(prog);
      this.shaderTargets.clear();
      this.shaderPrograms.clear();
      this.shadedTextures = new WeakMap();
      this.customShaders.length = 0;
    }

    createCamera(name) {
      const cam = { name, alpha: 1, zoom: 1, angle: 0, scrollX: 0, scrollY: 0, visible: true };
      this.cameras.set(name, cam);
      return cam;
    }

    getCamera(name) {
      return this.cameras.get(name) || null;
    }

    getTexture(img, nearest = false) {
      if (!img) return null;
      let entry = this.texCache.get(img);
      if (entry) return entry;
      const gl = this.gl;
      const iw = img.width || img.naturalWidth || 0;
      const ih = img.height || img.naturalHeight || 0;
      if (!iw || !ih) return null;

      let uploadSrc = img;
      // Safely downscale textures exceeding GPU MAX_TEXTURE_SIZE
      if (iw > this.maxTexSize || ih > this.maxTexSize) {
        const sc = this.maxTexSize / Math.max(iw, ih);
        const tw = Math.max(1, Math.floor(iw * sc));
        const th = Math.max(1, Math.floor(ih * sc));
        const tmp = document.createElement('canvas');
        tmp.width = tw;
        tmp.height = th;
        tmp.getContext('2d').drawImage(img, 0, 0, tw, th);
        uploadSrc = tmp;
      }

      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, uploadSrc);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const filter = nearest ? gl.NEAREST : gl.LINEAR;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);

      entry = { tex, w: iw, h: ih };
      this.texCache.set(img, entry);
      return entry;
    }

    warmImage(img, nearest = false) {
      if (!this.ready || !img) return;
      try { this.getTexture(img, nearest); } catch (_) {}
    }

    hide() {
      if (this.active) {
        this.canvas.style.display = 'none';
        this.active = false;
      }
    }

    beginFrame(cssW, cssH, dpr, usePostFX) {
      if (!this.ready) return false;
      this.frameSerial++;
      const pw = Math.max(1, Math.round(cssW * dpr));
      const ph = Math.max(1, Math.round(cssH * dpr));
      if (this.canvas.width !== pw || this.canvas.height !== ph) {
        this.canvas.width = pw;
        this.canvas.height = ph;
      }
      if (!this.active) {
        this.canvas.style.display = 'block';
        this.active = true;
      }
      this.width = cssW;
      this.height = cssH;
      this.dpr = dpr;
      this.usePostFX = Boolean(usePostFX);

      const gl = this.gl;
      if (this.usePostFX) {
        this._ensureFbo(pw, ph);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(0.02, 0.015, 0.06, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.enable(gl.BLEND);
      this.currentBlend = null;
      this.setBlendMode('source-over');

      gl.useProgram(this.spriteProg);
      gl.uniform2f(this.sLoc.res, cssW, cssH);
      gl.uniform1i(this.sLoc.tex, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
      gl.enableVertexAttribArray(this.sLoc.pos);
      gl.vertexAttribPointer(this.sLoc.pos, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(this.sLoc.uv);
      gl.vertexAttribPointer(this.sLoc.uv, 2, gl.FLOAT, false, 16, 8);
      return true;
    }

    setBlendMode(mode) {
      if (this.currentBlend === mode) return;
      this.currentBlend = mode;
      const gl = this.gl;
      if (mode === 'lighter') {
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE);
      } else if (mode === 'screen') {
        gl.blendFuncSeparate(gl.ONE_MINUS_DST_COLOR, gl.ONE, gl.ONE, gl.ONE);
      } else if (mode === 'multiply') {
        gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      } else {
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }
    }

    /**
     * Draws a textured sub-rect transformed by a 2D affine matrix [a, b, c, d, tx, ty]
     * matching Canvas 2D setTransform() space (CSS pixels).
     */
    shadedTexture(img, shader, nearest) {
      const source = this.getTexture(img, nearest);
      if (!source || !shader || !window.FangShaderLoader) return source;
      let shaders = this.shadedTextures.get(img);
      if (!shaders) { shaders = new Map(); this.shadedTextures.set(img, shaders); }
      let target = shaders.get(shader);
      const gl = this.gl;
      if (!target) {
        const w = Math.min(this.maxTexSize, source.w), h = Math.min(this.maxTexSize, source.h);
        const tex = gl.createTexture(), fbo = gl.createFramebuffer();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        target = { tex, fbo, w: source.w, h: source.h, pixelW: w, pixelH: h, frame: -1 };
        shaders.set(shader, target);
        this.shaderTargets.add(target);
      }
      if (target.frame === this.frameSerial) return target;
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, target.pixelW, target.pixelH);
      gl.disable(gl.BLEND);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.postBuf);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, source.tex);
      window.FangShaderLoader.applyShaderUniforms(gl, shader, target.pixelW, target.pixelH, this.frameTime || 0);
      if (shader.locs.pos >= 0) {
        gl.enableVertexAttribArray(shader.locs.pos);
        gl.vertexAttribPointer(shader.locs.pos, 2, gl.FLOAT, false, 0, 0);
      }
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      target.frame = this.frameSerial;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.usePostFX ? this.fbo : null);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0.02, 0.015, 0.06, 1);
      gl.enable(gl.BLEND);
      this.currentBlend = null;
      gl.useProgram(this.spriteProg);
      gl.uniform2f(this.sLoc.res, this.width, this.height);
      gl.uniform1i(this.sLoc.tex, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
      gl.enableVertexAttribArray(this.sLoc.pos);
      gl.vertexAttribPointer(this.sLoc.pos, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(this.sLoc.uv);
      gl.vertexAttribPointer(this.sLoc.uv, 2, gl.FLOAT, false, 16, 8);
      return target;
    }

    drawSubImageMatrix(img, sx, sy, sw, sh, dx, dy, dw, dh, mat, alpha = 1, tintHex = null, blendMode = 'source-over', rotated = false, nearest = false, shader = null) {
      const entry = shader ? this.shadedTexture(img, shader, nearest) : this.getTexture(img, nearest);
      if (!entry || alpha <= 0.005) return;
      const gl = this.gl;
      this.setBlendMode(blendMode || 'source-over');

      const [a, b, c, d, tx, ty] = mat;
      const x0 = dx, y0 = dy;
      const x1 = dx + dw, y1 = dy + dh;

      const u0 = sx / entry.w;
      const v0 = sy / entry.h;
      const u1 = (sx + sw) / entry.w;
      const v1 = (sy + sh) / entry.h;

      const q = this.quadVerts;
      // 4 corners in TRIANGLE_STRIP order: TL, TR, BL, BR
      q[0] = a * x0 + c * y0 + tx; q[1] = b * x0 + d * y0 + ty;
      q[4] = a * x1 + c * y0 + tx; q[5] = b * x1 + d * y0 + ty;
      q[8] = a * x0 + c * y1 + tx; q[9] = b * x0 + d * y1 + ty;
      q[12] = a * x1 + c * y1 + tx; q[13] = b * x1 + d * y1 + ty;

      if (rotated) {
        // Sparrow rotated frames are stored 90° CW in atlas
        q[2] = u1; q[3] = v0;
        q[6] = u1; q[7] = v1;
        q[10] = u0; q[11] = v0;
        q[14] = u0; q[15] = v1;
      } else {
        q[2] = u0; q[3] = v0;
        q[6] = u1; q[7] = v0;
        q[10] = u0; q[11] = v1;
        q[14] = u1; q[15] = v1;
      }

      const [r, g, bl] = parseHexRgb(tintHex);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, entry.tex);
      gl.uniform4f(this.sLoc.tint, r, g, bl, alpha);
      gl.bufferData(gl.ARRAY_BUFFER, q, gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    endFrame(fx, timeSec) {
      if (!this.ready || !this.usePostFX) return;
      const gl = this.gl;
      const w = this.canvas.width;
      const h = this.canvas.height;
      gl.disable(gl.BLEND);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.postBuf);

      // Ping-pong any active mod-bundled custom OpenFL .frag shaders first
      let readTex = this.fboTex;
      let writeFbo = this.fbo2;
      let writeTex = this.fboTex2;
      if (window.FangShaderLoader && this.customShaders.length) {
        for (const sh of this.customShaders) {
          if (sh.enabled === false) continue;
          gl.bindFramebuffer(gl.FRAMEBUFFER, writeFbo);
          gl.viewport(0, 0, w, h);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, readTex);
          window.FangShaderLoader.applyShaderUniforms(gl, sh, w, h, timeSec);
          if (sh.locs.pos >= 0) {
            gl.enableVertexAttribArray(sh.locs.pos);
            gl.vertexAttribPointer(sh.locs.pos, 2, gl.FLOAT, false, 0, 0);
          }
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          // swap ping-pong buffers
          const nextRead = writeTex;
          writeTex = readTex;
          readTex = nextRead;
          writeFbo = (writeFbo === this.fbo2) ? this.fbo : this.fbo2;
        }
      }

      // Final built-in GLSL post-FX pass to screen
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);

      gl.useProgram(this.postProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, readTex);
      gl.enableVertexAttribArray(this.pLoc.pos);
      gl.vertexAttribPointer(this.pLoc.pos, 2, gl.FLOAT, false, 0, 0);

      gl.uniform2f(this.pLoc.res, w, h);
      gl.uniform1f(this.pLoc.time, timeSec || 0);
      gl.uniform1f(this.pLoc.sat, fx?.saturation ?? 1);
      gl.uniform1f(this.pLoc.con, fx?.contrast ?? 1);
      gl.uniform1f(this.pLoc.bloom, fx?.bloom || 0);
      gl.uniform1f(this.pLoc.warp, fx?.warp || 0);
      gl.uniform1f(this.pLoc.radial, fx?.radial || 0);
      gl.uniform1f(this.pLoc.heatwave, fx?.heatwave || 0);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }

  // Tiny 2D affine matrix helper [a, b, c, d, tx, ty]
  function matMul(m1, m2) {
    return [
      m1[0] * m2[0] + m1[2] * m2[1],
      m1[1] * m2[0] + m1[3] * m2[1],
      m1[0] * m2[2] + m1[2] * m2[3],
      m1[1] * m2[2] + m1[3] * m2[3],
      m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
      m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
    ];
  }
  const matTranslate = (m, x, y) => matMul(m, [1, 0, 0, 1, x, y]);
  const matScale = (m, sx, sy) => matMul(m, [sx, 0, 0, sy, 0, 0]);
  const matRotate = (m, rad) => {
    const c = Math.cos(rad), s = Math.sin(rad);
    return matMul(m, [c, s, -s, c, 0, 0]);
  };
  const matSkewX = (m, deg) => {
    const t = Math.max(-0.5, Math.min(0.5, Math.tan((deg * Math.PI) / 180)));
    return matMul(m, [1, 0, t, 1, 0, 0]);
  };
  const matSkewY = (m, deg) => {
    const t = Math.max(-0.5, Math.min(0.5, Math.tan((deg * Math.PI) / 180)));
    return matMul(m, [1, t, 0, 1, 0, 0]);
  };

  window.FangWebGL = {
    WebGLSpriteRenderer,
    matMul,
    matTranslate,
    matScale,
    matRotate,
    matSkewX,
    matSkewY,
  };
})();
