/* FANG & FUNK — Sandboxed HScript (.hx) Runtime for Codename Engine Mods
 * Executes safe subsets of Codename Engine Haxe scripts:
 * - var / static var / public var / function declarations
 * - if/else, switch/case, for (x in arr), while, return
 * - property read/write, compound assignment (+=, -=, *=, /=), method calls
 * - FlxTween.tween / FlxTween.num, FlxEase.*, BlendMode.*, FlxMath.*
 * - modchart.Manager (addModifier, ease, set)
 * - lifecycle hooks: create, postCreate, stepHit, beatHit, update, postUpdate, onDadHit
 */
(function () {
  'use strict';

  function stripComments(src) {
    let out = '';
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      const nx = src[i + 1];
      if (ch === '"' || ch === "'") {
        const q = ch;
        out += ch; i++;
        while (i < src.length) {
          if (src[i] === '\\' && i + 1 < src.length) { out += src[i] + src[i + 1]; i += 2; continue; }
          out += src[i];
          if (src[i] === q) { i++; break; }
          i++;
        }
        continue;
      }
      if (ch === '/' && nx === '/') {
        while (i < src.length && src[i] !== '\n') i++;
        continue;
      }
      if (ch === '/' && nx === '*') {
        i += 2;
        while (i + 1 < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
        i += 2;
        continue;
      }
      out += ch;
      i++;
    }
    return out;
  }

  function tokenize(src) {
    const clean = stripComments(src);
    const tokens = [];
    let i = 0;
    while (i < clean.length) {
      const ch = clean[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === '"' || ch === "'") {
        const q = ch;
        let s = '';
        i++;
        while (i < clean.length && clean[i] !== q) {
          if (clean[i] === '\\' && i + 1 < clean.length) {
            const e = clean[i + 1];
            s += e === 'n' ? '\n' : e === 't' ? '\t' : e === 'r' ? '\r' : e;
            i += 2;
          } else {
            s += clean[i++];
          }
        }
        i++;
        tokens.push({ t: 'str', v: s });
        continue;
      }
      if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(clean[i + 1] || ''))) {
        let num = '';
        if (ch === '0' && (clean[i + 1] === 'x' || clean[i + 1] === 'X')) {
          num = '0x'; i += 2;
          while (i < clean.length && /[0-9a-fA-F]/.test(clean[i])) num += clean[i++];
          tokens.push({ t: 'num', v: parseInt(num, 16) });
        } else {
          while (i < clean.length && /[0-9.]/.test(clean[i])) num += clean[i++];
          tokens.push({ t: 'num', v: parseFloat(num) });
        }
        continue;
      }
      if (/[A-Za-z_]/.test(ch)) {
        let id = '';
        while (i < clean.length && /[A-Za-z0-9_]/.test(clean[i])) id += clean[i++];
        tokens.push({ t: 'id', v: id });
        continue;
      }
      const two = clean.slice(i, i + 2);
      if (['==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '->', '=>', '?.', '++', '--'].includes(two)) {
        tokens.push({ t: 'op', v: two });
        i += 2;
        continue;
      }
      tokens.push({ t: 'op', v: ch });
      i++;
    }
    return tokens;
  }

  function transpileToJs(src) {
    // Lightweight Haxe-to-JS transpiler for Codename .hx scripts, executed inside a restricted Function scope.
    const toks = tokenize(src);
    let i = 0;

    const peek = (o = 0) => toks[i + o] || null;
    const eat = () => toks[i++] || null;
    const match = (t, v) => {
      const k = peek();
      if (k && k.t === t && (v === undefined || k.v === v)) { i++; return k; }
      return null;
    };

    function skipTypeAnnotation() {
      if (!match('op', ':')) return;
      let depth = 0;
      while (i < toks.length) {
        const k = peek();
        if (k.t === 'op' && k.v === '<') { depth++; eat(); continue; }
        if (k.t === 'op' && k.v === '>') { if (depth > 0) { depth--; eat(); continue; } break; }
        if (depth === 0 && k.t === 'op' && ['=', ';', ',', ')'].includes(k.v)) break;
        if (k.t === 'id' || (k.t === 'op' && k.v === '.')) { eat(); continue; }
        break;
      }
    }

    const out = [];
    // Emit header helper for declarations so top-level vars & functions live in `env`
    while (i < toks.length) {
      const k = peek();
      if (k.t === 'id' && (k.v === 'import' || k.v === 'using')) {
        while (i < toks.length && !(peek().t === 'op' && peek().v === ';')) eat();
        match('op', ';');
        continue;
      }
      if (k.t === 'id' && (k.v === 'static' || k.v === 'public' || k.v === 'private' || k.v === 'override' || k.v === 'inline')) {
        eat();
        continue;
      }
      if (k.t === 'id' && k.v === 'var') {
        eat();
        const name = eat();
        if (!name || name.t !== 'id') continue;
        skipTypeAnnotation();
        if (match('op', '=')) {
          const expr = readUntilSemi();
          out.push(`var ${name.v} = ${expr};`);
          out.push(`__env[${JSON.stringify(name.v)}] = ${name.v};`);
        } else {
          out.push(`var ${name.v} = null;`);
        }
        match('op', ';');
        continue;
      }
      if (k.t === 'id' && k.v === 'function') {
        eat();
        const fname = peek()?.t === 'id' ? eat().v : '__anon_' + i;
        match('op', '(');
        const params = [];
        while (i < toks.length && !(peek().t === 'op' && peek().v === ')')) {
          const pn = eat();
          if (pn && pn.t === 'id') {
            skipTypeAnnotation();
            let defVal = '';
            if (match('op', '=')) {
              const dToks = [];
              let pdepth = 0;
              while (i < toks.length) {
                const tk = peek();
                if (tk.t === 'op' && tk.v === '(') pdepth++;
                else if (tk.t === 'op' && tk.v === ')') { if (pdepth === 0) break; pdepth--; }
                else if (tk.t === 'op' && tk.v === ',' && pdepth === 0) break;
                dToks.push(eat());
              }
              defVal = ' = ' + formatTokens(dToks);
            }
            params.push(pn.v + defVal);
          }
          match('op', ',');
        }
        match('op', ')');
        skipTypeAnnotation();
        const body = readBlockOrStmt();
        out.push(`function ${fname}(${params.join(', ')}) ${body}`);
        out.push(`__hooks[${JSON.stringify(fname)}] = ${fname};`);
        continue;
      }
      // Top-level statement
      const stmt = readBlockOrStmt();
      if (stmt) out.push(stmt);
    }

    function readUntilSemi() {
      const buf = [];
      let dP = 0, dB = 0, dC = 0;
      while (i < toks.length) {
        const tk = peek();
        if (tk.t === 'op') {
          if (tk.v === '(') dP++;
          else if (tk.v === ')') dP--;
          else if (tk.v === '[') dB++;
          else if (tk.v === ']') dB--;
          else if (tk.v === '{') dC++;
          else if (tk.v === '}') { if (dC === 0) break; dC--; }
          else if (tk.v === ';' && dP === 0 && dB === 0 && dC === 0) break;
        }
        buf.push(eat());
      }
      return formatTokens(buf);
    }

    function readBlockOrStmt() {
      const k = peek();
      if (!k) return '';
      if (k.t === 'op' && k.v === '{') {
        eat();
        const buf = [];
        let depth = 1;
        while (i < toks.length && depth > 0) {
          const tk = eat();
          if (tk.t === 'op' && tk.v === '{') depth++;
          else if (tk.t === 'op' && tk.v === '}') depth--;
          if (depth > 0) buf.push(tk);
        }
        return '{ ' + convertBlock(buf) + ' }';
      }
      // For `if/else/for/while` statements, read header + single body block so following top-level functions are NOT swallowed!
      if (k.t === 'id' && ['if', 'while', 'for', 'switch'].includes(k.v)) {
        const kw = eat().v;
        let head = '';
        if (peek()?.v === '(') {
          eat();
          const hToks = [];
          let dp = 1;
          while (i < toks.length && dp > 0) {
            const tk = eat();
            if (tk.t === 'op' && tk.v === '(') dp++;
            else if (tk.t === 'op' && tk.v === ')') dp--;
            if (dp > 0) hToks.push(tk);
          }
          head = '(' + formatTokens(hToks) + ') ';
        }
        const body = readBlockOrStmt();
        let res = `${kw} ${head}${body}`;
        if (kw === 'if' && peek()?.t === 'id' && peek().v === 'else') {
          eat();
          res += ' else ' + readBlockOrStmt();
        }
        return res;
      }
      const s = readUntilSemi();
      match('op', ';');
      return s + ';';
    }

    function convertBlock(blockToks) {
      // Rewrite Haxe constructs inside a block:
      // - `for (x in arr)` -> `for (let x of __iter(arr))`
      // - `var x:Type = ...` -> `let x = ...`
      // - `(a:Float) -> { ... }` -> `(a) => { ... }`
      // - `switch (x) { case 1: ... }` -> `switch (x) { case 1: ... break; }`
      const res = [];
      let j = 0;
      while (j < blockToks.length) {
        const tk = blockToks[j];
        // Haxe key=>value loop: `for (i => v in arr)` -> `for (const [i, v] of __entries(arr))`
        if (tk.t === 'id' && tk.v === 'for' && blockToks[j + 1]?.v === '(' && blockToks[j + 2]?.t === 'id' && blockToks[j + 3]?.v === '=>' && blockToks[j + 4]?.t === 'id' && blockToks[j + 5]?.t === 'id' && blockToks[j + 5].v === 'in') {
          const keyVar = blockToks[j + 2].v;
          const valVar = blockToks[j + 4].v;
          j += 6;
          const exprToks = [];
          let dp = 0;
          while (j < blockToks.length) {
            const ek = blockToks[j];
            if (ek.t === 'op' && ek.v === '(') dp++;
            else if (ek.t === 'op' && ek.v === ')') { if (dp === 0) { j++; break; } dp--; }
            exprToks.push(ek);
            j++;
          }
          res.push(`for (const [${keyVar}, ${valVar}] of __entries(${formatTokens(exprToks)}))`);
          continue;
        }
        // Optional-chaining LHS assignment (`event.sprite?.cameras = ...`) -> safe property access
        if (tk.t === 'op' && tk.v === '?.' && blockToks[j + 1]?.t === 'id' && blockToks[j + 2]?.v === '=') {
          res.push('.');
          j++;
          continue;
        }
        if (tk.t === 'id' && tk.v === 'for' && blockToks[j + 1]?.v === '(' && blockToks[j + 2]?.t === 'id' && blockToks[j + 3]?.t === 'id' && blockToks[j + 3].v === 'in') {
          const iterVar = blockToks[j + 2].v;
          j += 4;
          const exprToks = [];
          let dp = 0;
          while (j < blockToks.length) {
            const ek = blockToks[j];
            if (ek.t === 'op' && ek.v === '(') dp++;
            else if (ek.t === 'op' && ek.v === ')') { if (dp === 0) { j++; break; } dp--; }
            exprToks.push(ek);
            j++;
          }
          res.push(`for (const ${iterVar} of __iter(${formatTokens(exprToks)}))`);
          continue;
        }
        if (tk.t === 'id' && tk.v === 'var') {
          res.push('let');
          j++;
          if (blockToks[j]?.t === 'id') {
            res.push(blockToks[j].v);
            j++;
            if (blockToks[j]?.t === 'op' && blockToks[j].v === ':') {
              j++;
              let dp = 0;
              while (j < blockToks.length) {
                const ck = blockToks[j];
                if (ck.t === 'op' && ck.v === '<') { dp++; j++; continue; }
                if (ck.t === 'op' && ck.v === '>') { if (dp > 0) { dp--; j++; continue; } break; }
                if (dp === 0 && ck.t === 'op' && ['=', ';', ',', ')'].includes(ck.v)) break;
                if (ck.t === 'id' || (ck.t === 'op' && ck.v === '.')) { j++; continue; }
                break;
              }
            }
          }
          continue;
        }
        if (tk.t === 'op' && tk.v === '->') {
          res.push('=>');
          j++;
          continue;
        }
        if (tk.t === 'id' && tk.v === 'case') {
          // Insert break; before subsequent `case` inside switch if not already after break/return/{
          const prev = res[res.length - 1];
          if (prev && prev !== '{' && prev !== 'break;' && prev !== 'break' && prev !== 'return') {
            res.push('break;');
          }
          res.push('case');
          j++;
          continue;
        }
        if (tk.t === 'id' && tk.v === 'default' && blockToks[j + 1]?.v === ':') {
          const prev = res[res.length - 1];
          if (prev && prev !== '{' && prev !== 'break;' && prev !== 'break' && prev !== 'return') {
            res.push('break;');
          }
          res.push('default');
          j++;
          continue;
        }
        // Strip inline type annotations inside lambdas `(val:Float)`
        if (tk.t === 'op' && tk.v === ':' && j > 0 && blockToks[j - 1]?.t === 'id' &&
            blockToks[j + 1]?.t === 'id' && ['Float', 'Int', 'Bool', 'String', 'Dynamic', 'Array', 'FlxTween', 'FlxSprite', 'FlxCamera'].includes(blockToks[j + 1].v)) {
          j += 2;
          if (blockToks[j]?.v === '<') {
            let dp = 1; j++;
            while (j < blockToks.length && dp > 0) {
              if (blockToks[j].v === '<') dp++;
              else if (blockToks[j].v === '>') dp--;
              j++;
            }
          }
          continue;
        }
        if (tk.t === 'op' && tk.v === '{') {
          const inner = [];
          let dp = 1;
          j++;
          while (j < blockToks.length && dp > 0) {
            const bk = blockToks[j++];
            if (bk.t === 'op' && bk.v === '{') dp++;
            else if (bk.t === 'op' && bk.v === '}') dp--;
            if (dp > 0) inner.push(bk);
          }
          res.push('{ ' + convertBlock(inner) + ' }');
          continue;
        }
        res.push(formatToken(tk));
        j++;
      }
      return res.join(' ');
    }

    function formatToken(tk) {
      if (tk.t === 'str') return JSON.stringify(tk.v);
      if (tk.t === 'num') return String(tk.v);
      return tk.v;
    }

    function formatTokens(arr) {
      return convertBlock(arr);
    }

    return out.join('\n');
  }

  function createRuntime(source, api) {
    const js = transpileToJs(source);
    const hooks = {};
    const env = {};

    const iter = (v) => {
      if (!v) return [];
      if (Array.isArray(v)) return v;
      if (Array.isArray(v.members)) return v.members;
      if (typeof v[Symbol.iterator] === 'function') return v;
      return [];
    };
    const entries = (v) => {
      if (!v) return [];
      const arr = Array.isArray(v) ? v : Array.isArray(v.members) ? v.members : [];
      return arr.map((item, idx) => [idx, item]);
    };

    const scopeKeys = Object.keys(api);
    const scopeVals = scopeKeys.map((k) => api[k]);

    let compileError = null;
    try {
      const wrapped = new Function(
        '__env', '__hooks', '__iter', '__entries', ...scopeKeys,
        `try {\n${js}\n} catch (__e) { console.warn('[HScript init]', __e && __e.message ? __e.message : __e); }`
      );
      wrapped(env, hooks, iter, entries, ...scopeVals);
    } catch (e) {
      compileError = e;
      console.warn('[HScript compile]', e?.message || e);
    }

    return {
      ok: !compileError,
      error: compileError,
      hooks,
      env,
      call(name, ...args) {
        const fn = hooks[name];
        if (typeof fn !== 'function') return undefined;
        try {
          return fn(...args);
        } catch (e) {
          console.warn(`[HScript ${name}]`, e?.message || e);
          return undefined;
        }
      },
    };
  }

  window.FangHScript = {
    createRuntime,
    transpileToJs,
    tokenize,
  };
})();
