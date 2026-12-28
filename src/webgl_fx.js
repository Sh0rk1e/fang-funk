/* FANG & FUNK — Real GPU WebGL Post-Processing Shader Compositor
 * Renders the game canvas as a WebGL texture and executes real GLSL fragment
 * shaders on the GPU (saturation, contrast, bloom, barrel warp, radial blur,
 * heatwave distortion, and vignette/tint) with automatic 2D fallback.
 */
(function () {
  'use strict';

  const VERT_SRC = `
    attribute vec2 a_pos;
    varying vec2 v_uv;
    void main() {
      v_uv = a_pos * 0.5 + 0.5;
      v_uv.y = 1.0 - v_uv.y;
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }
  `;

  const FRAG_SRC = `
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
      float r2 = dot(c, c);
      c *= 1.0 + amt * r2 * 0.28;
      return c + 0.5;
    }

    vec3 applySatCon(vec3 col, float sat, float con) {
      float lum = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(lum), col, sat);
      col = (col - 0.5) * con + 0.5;
      return col;
    }

    void main() {
      vec2 uv = v_uv;

      // Heatwave / drunk horizontal wave distortion
      if (abs(u_heatwave) > 0.001) {
        uv.x += sin(uv.y * 28.0 + u_time * 4.2) * u_heatwave * 0.025;
        uv.y += cos(uv.x * 18.0 + u_time * 3.1) * u_heatwave * 0.012;
      }

      // Barrel / warp distortion
      uv = applyWarp(uv, u_warp);
      uv = clamp(uv, 0.001, 0.999);

      vec3 col = texture2D(u_tex, uv).rgb;

      // Radial zoom blur (lightweight 5-tap)
      if (u_radial > 0.002) {
        vec2 dir = (uv - 0.5) * u_radial * 0.6;
        vec3 acc = col * 0.36;
        acc += texture2D(u_tex, clamp(uv - dir * 0.5, 0.001, 0.999)).rgb * 0.24;
        acc += texture2D(u_tex, clamp(uv - dir * 1.0, 0.001, 0.999)).rgb * 0.16;
        acc += texture2D(u_tex, clamp(uv - dir * 1.5, 0.001, 0.999)).rgb * 0.14;
        acc += texture2D(u_tex, clamp(uv - dir * 2.0, 0.001, 0.999)).rgb * 0.10;
        col = acc;
      }

      // Bloom glow (8-tap GPU box/ring around bright pixels)
      if (u_bloom > 0.05) {
        vec2 px = (1.0 / max(u_res, vec2(1.0))) * (2.0 + u_bloom * 1.4);
        vec3 b = vec3(0.0);
        b += texture2D(u_tex, clamp(uv + vec2( px.x,  0.0), 0.001, 0.999)).rgb;
        b += texture2D(u_tex, clamp(uv + vec2(-px.x,  0.0), 0.001, 0.999)).rgb;
        b += texture2D(u_tex, clamp(uv + vec2( 0.0,  px.y), 0.001, 0.999)).rgb;
        b += texture2D(u_tex, clamp(uv + vec2( 0.0, -px.y), 0.001, 0.999)).rgb;
        b += texture2D(u_tex, clamp(uv + vec2( px.x,  px.y), 0.001, 0.999)).rgb;
        b += texture2D(u_tex, clamp(uv + vec2(-px.x,  px.y), 0.001, 0.999)).rgb;
        b += texture2D(u_tex, clamp(uv + vec2( px.x, -px.y), 0.001, 0.999)).rgb;
        b += texture2D(u_tex, clamp(uv + vec2(-px.x, -px.y), 0.001, 0.999)).rgb;
        b *= 0.125;
        vec3 bright = max(b - vec3(0.45), vec3(0.0));
        col += bright * min(1.2, u_bloom * 0.18);
      }

      // Saturation & contrast
      col = applySatCon(col, max(0.0, u_saturation), max(0.2, u_contrast));

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `;

  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.warn('[WebGLFX shader]', gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  class WebGLPostFX {
    constructor(sourceCanvas) {
      this.src = sourceCanvas;
      this.overlay = document.createElement('canvas');
      this.overlay.className = 'webgl-fx-overlay';
      this.overlay.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1;display:none;';
      this.active = false;
      this.ready = false;

      try {
        const gl = this.overlay.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: false })
          || this.overlay.getContext('experimental-webgl', { alpha: false });
        if (!gl) return;
        const vs = compile(gl, gl.VERTEX_SHADER, VERT_SRC);
        const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
        if (!vs || !fs) {
          if (vs) gl.deleteShader(vs);
          if (fs) gl.deleteShader(fs);
          return;
        }
        const prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        gl.detachShader(prog, vs);
        gl.detachShader(prog, fs);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
          console.warn('[WebGLFX link]', gl.getProgramInfoLog(prog));
          gl.deleteProgram(prog);
          return;
        }
        gl.useProgram(prog);

        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const aPos = gl.getAttribLocation(prog, 'a_pos');
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

        this.gl = gl;
        this.prog = prog;
        this.tex = tex;
        this.loc = {
          res: gl.getUniformLocation(prog, 'u_res'),
          time: gl.getUniformLocation(prog, 'u_time'),
          sat: gl.getUniformLocation(prog, 'u_saturation'),
          con: gl.getUniformLocation(prog, 'u_contrast'),
          bloom: gl.getUniformLocation(prog, 'u_bloom'),
          warp: gl.getUniformLocation(prog, 'u_warp'),
          radial: gl.getUniformLocation(prog, 'u_radial'),
          heatwave: gl.getUniformLocation(prog, 'u_heatwave'),
        };

        if (sourceCanvas.parentElement) {
          sourceCanvas.parentElement.insertBefore(this.overlay, sourceCanvas.nextSibling);
        }
        this.ready = true;
      } catch (e) {
        console.warn('[WebGLFX init]', e?.message || e);
      }
    }

    render(fx, timeSec) {
      if (!this.ready || !fx) return false;
      const needsGl = (
        Math.abs((fx.saturation ?? 1) - 1) > 0.015 ||
        Math.abs((fx.contrast ?? 1) - 1) > 0.015 ||
        (fx.bloom || 0) > 0.05 ||
        Math.abs(fx.warp || 0) > 0.01 ||
        (fx.radial || 0) > 0.002 ||
        Math.abs(fx.heatwave || 0) > 0.002
      );
      if (!needsGl) {
        if (this.active) {
          this.overlay.style.display = 'none';
          this.active = false;
        }
        return false;
      }

      if (!this.active) {
        this.overlay.style.display = 'block';
        this.active = true;
      }

      const w = this.src.width;
      const h = this.src.height;
      if (this.overlay.width !== w || this.overlay.height !== h) {
        this.overlay.width = w;
        this.overlay.height = h;
      }

      const gl = this.gl;
      gl.viewport(0, 0, w, h);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.src);

      gl.uniform2f(this.loc.res, w, h);
      gl.uniform1f(this.loc.time, timeSec || 0);
      gl.uniform1f(this.loc.sat, fx.saturation ?? 1);
      gl.uniform1f(this.loc.con, fx.contrast ?? 1);
      gl.uniform1f(this.loc.bloom, fx.bloom || 0);
      gl.uniform1f(this.loc.warp, fx.warp || 0);
      gl.uniform1f(this.loc.radial, fx.radial || 0);
      gl.uniform1f(this.loc.heatwave, fx.heatwave || 0);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return true;
    }

    hide() {
      if (this.active) {
        this.overlay.style.display = 'none';
        this.active = false;
      }
    }
  }

  window.FangWebGLFX = { WebGLPostFX };
})();
