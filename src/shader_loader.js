/* FANG & FUNK — OpenFL / Flixel .frag -> WebGL GLSL Shader Translator
 * Automatically converts mod-bundled OpenFL fragment shaders (#pragma header,
 * openfl_TextureCoordv, openfl_TextureSize, flixel_texture2D, bitmap, etc.)
 * into WebGL 1.0 GLSL ES programs with dynamic uniform discovery.
 */
(function () {
  'use strict';

  const DEFAULT_VERT = `
    attribute vec2 a_pos;
    varying vec2 openfl_TextureCoordv;
    void main() {
      openfl_TextureCoordv = a_pos * 0.5 + 0.5;
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }
  `;

  const OPENFL_PREAMBLE = `
    precision mediump float;
    varying vec2 openfl_TextureCoordv;
    uniform sampler2D bitmap;
    uniform vec2 openfl_TextureSize;
    uniform float iTime;
    vec4 flixel_texture2D(sampler2D s, vec2 uv) {
      return texture2D(s, clamp(uv, 0.001, 0.999));
    }
  `;

  function translateOpenFLFrag(rawSource) {
    if (!rawSource || typeof rawSource !== 'string') return '';
    let src = rawSource
      .replace(/\r\n/g, '\n')
      .replace(/^\s*#version[^\n]*\n?/gm, '')
      .replace(/^\s*precision\s+(lowp|mediump|highp)\s+float\s*;\s*$/gm, '')
      .replace(/\btexture\s*\(/g, 'texture2D(')
      .replace(/\biResolution\.xy\b/g, 'openfl_TextureSize')
      .replace(/\biResolution\b/g, 'vec3(openfl_TextureSize, 1.0)');

    if (/^\s*#pragma\s+header\b/m.test(src)) {
      src = src.replace(/^\s*#pragma\s+header\b.*$/m, OPENFL_PREAMBLE);
    } else {
      src = OPENFL_PREAMBLE + '\n' + src;
    }

    // Rename fragColor/outColor only if shader uses Shadertoy-style mainImage
    if (/void\s+mainImage\s*\(/.test(src) && !/void\s+main\s*\(/.test(src)) {
      src += `\nvoid main() { vec4 c = vec4(0.0); mainImage(c, openfl_TextureCoordv * openfl_TextureSize); gl_FragColor = c; }\n`;
    }

    // OpenFL shaders sometimes initialize globals from varying or uniform values.
    // GLSL ES requires those assignments to run inside main.
    const assignments = [];
    const original = src;
    src = src.replace(/^[ \t]*(vec[234]|float|int)\s+(\w+)\s*=\s*([^;\n]+);/gm, (line, type, name, value, offset) => {
      const before = original.slice(0, offset).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
      if ((before.match(/\{/g) || []).length !== (before.match(/\}/g) || []).length) return line;
      if (!/\b(openfl_TextureCoordv|openfl_TextureSize|iTime)\b/.test(value)) return line;
      assignments.push(name + ' = ' + value + ';');
      return type + ' ' + name + ';';
    });
    let hasTime = false;
    src = src.replace(/^\s*uniform\s+float\s+iTime\s*;[ \t]*$/gm, line => {
      if (hasTime) return '';
      hasTime = true;
      return line;
    });
    if (assignments.length) src = src.replace(/void\s+main\s*\(\s*\)\s*\{/, match => match + '\n' + assignments.join('\n') + '\n');

    return src;
  }

  function extractUniforms(glslSource) {
    const uniforms = [];
    const re = /^\s*uniform\s+(float|int|bool|vec2|vec3|vec4|sampler2D)\s+([A-Za-z_]\w*)(?:\s*\[\s*\d+\s*\])?\s*;/gm;
    let m;
    while ((m = re.exec(glslSource)) !== null) {
      if (['bitmap', 'openfl_TextureSize', 'iTime'].includes(m[2])) continue;
      uniforms.push({ type: m[1], name: m[2] });
    }
    return uniforms;
  }

  function compileCustomShader(gl, rawFragSource, label = 'custom') {
    if (!gl || !rawFragSource) return null;
    const fragSrc = translateOpenFLFrag(rawFragSource);

    const compile = (type, code) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, code);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn(`[ShaderLoader:${label}]`, gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, DEFAULT_VERT);
    const fs = compile(gl.FRAGMENT_SHADER, fragSrc);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return null;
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
      console.warn(`[ShaderLoader:${label} link]`, gl.getProgramInfoLog(prog));
      gl.deleteProgram(prog);
      return null;
    }

    const declared = extractUniforms(fragSrc);
    const locs = {
      pos: gl.getAttribLocation(prog, 'a_pos'),
      bitmap: gl.getUniformLocation(prog, 'bitmap'),
      texSize: gl.getUniformLocation(prog, 'openfl_TextureSize'),
      iTime: gl.getUniformLocation(prog, 'iTime'),
    };
    const values = {};
    for (const u of declared) {
      locs[u.name] = gl.getUniformLocation(prog, u.name);
      values[u.name] = u.type === 'vec4' ? [1, 1, 1, 1]
        : u.type === 'vec3' ? [1, 1, 1]
        : u.type === 'vec2' ? [0.5, 0.5]
        : u.type === 'bool' ? false
        : 0;
    }

    return { label, prog, declared, locs, values };
  }

  function applyShaderUniforms(gl, shader, texW, texH, timeSec) {
    if (!gl || !shader) return;
    gl.useProgram(shader.prog);
    if (shader.locs.bitmap) gl.uniform1i(shader.locs.bitmap, 0);
    if (shader.locs.texSize) gl.uniform2f(shader.locs.texSize, texW, texH);
    if (shader.locs.iTime) gl.uniform1f(shader.locs.iTime, shader.time ?? timeSec ?? 0);

    for (const u of shader.declared) {
      const loc = shader.locs[u.name];
      if (!loc) continue;
      const v = shader.values[u.name];
      if (u.type === 'float') gl.uniform1f(loc, Number(v) || 0);
      else if (u.type === 'int') gl.uniform1i(loc, Math.round(Number(v) || 0));
      else if (u.type === 'bool') gl.uniform1i(loc, v ? 1 : 0);
      else if (u.type === 'vec2' && Array.isArray(v)) gl.uniform2f(loc, Number(v[0]) || 0, Number(v[1]) || 0);
      else if (u.type === 'vec3' && Array.isArray(v)) gl.uniform3f(loc, Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0);
      else if (u.type === 'vec4' && Array.isArray(v)) gl.uniform4f(loc, Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0, Number(v[3]) ?? 1);
    }
  }

  window.FangShaderLoader = {
    translateOpenFLFrag,
    extractUniforms,
    compileCustomShader,
    applyShaderUniforms,
  };
})();
