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
          while (i < clean.length && /[0-9]/.test(clean[i])) num += clean[i++];
          if (clean[i] === '.' && /[0-9]/.test(clean[i + 1] || '')) {
            num += clean[i++];
            while (i < clean.length && /[0-9]/.test(clean[i])) num += clean[i++];
          }
          if (!num && ch === '.') num = '0' + clean[i++];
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
      const three = clean.slice(i, i + 3);
      if (three === '??=' || three === '>>>') {
        tokens.push({ t: 'op', v: three });
        i += 3;
        continue;
      }
      const two = clean.slice(i, i + 2);
      if (clean.slice(i, i + 3) === '...') {
        tokens.push({ t: 'op', v: '...' });
        i += 3;
        continue;
      }
      if (['==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '->', '=>', '?.', '??', '++', '--', '<<', '>>'].includes(two)) {
        tokens.push({ t: 'op', v: two });
        i += 2;
        continue;
      }
      tokens.push({ t: 'op', v: ch });
      i++;
    }
    return tokens;
  }

  function stripParameterTypes(tokens) {
    const result = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.v === '?' && tokens[i + 1]?.t === 'id') continue;
      if (token.v === ':' && result.length && result[result.length - 1]?.t === 'id') {
        i++;
        let angleDepth = 0, bracketDepth = 0;
        while (i < tokens.length) {
          const current = tokens[i];
          if (current.v === '<') angleDepth++;
          else if (current.v === '>' && angleDepth > 0) angleDepth--;
          else if (current.v === '[' || current.v === '(') bracketDepth++;
          else if ((current.v === ']' || current.v === ')') && bracketDepth > 0) bracketDepth--;
          else if (angleDepth === 0 && bracketDepth === 0 && [',', '=', ')', '=>'].includes(current.v)) { i--; break; }
          i++;
        }
        continue;
      }
      result.push(token);
    }
    return result;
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
        if (k.t === 'op' && (k.v === '>' || k.v === '>>' || k.v === '>>>')) {
          if (depth > 0) { depth = Math.max(0, depth - k.v.length); eat(); continue; }
          break;
        }
        if (depth === 0 && k.t === 'id' && ['return', 'if', 'for', 'while'].includes(k.v)) break;
        if (depth === 0 && k.t === 'op' && ['=', ';', ',', ')'].includes(k.v)) break;
        if (k.t === 'id' || (k.t === 'op' && (k.v === '.' || k.v === ','))) { eat(); continue; }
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
      if (k.t === 'id' && ['static', 'public', 'private', 'override', 'inline'].includes(k.v)) {
        eat();
        continue;
      }
      if (k.t === 'id' && k.v === 'class') {
        eat();
        const name = eat()?.v;
        const parent = [];
        if (match('id', 'extends')) {
          while (peek() && peek().v !== '{') parent.push(eat());
        }
        if (!match('op', '{')) continue;
        const body = [];
        let depth = 1;
        while (peek() && depth) {
          const token = eat();
          if (token.v === '{') depth++;
          else if (token.v === '}') depth--;
          if (depth) body.push(token);
        }
        const fields = new Set(['frames', 'animation', 'scale', 'angle', 'alpha', 'velocity', 'scrollFactor',
          'setPosition', 'forceIsOnScreen', 'x', 'y', 'visible', 'color', 'active', 'destroy']);
        for (let n = 0; n < body.length; n++) if (body[n].v === 'var' && body[n + 1]?.t === 'id') fields.add(body[n + 1].v);
        const members = [];
        let c = 0;
        while (c < body.length) {
          while (['public', 'private', 'static', 'override', 'inline'].includes(body[c]?.v)) c++;
          const kind = body[c++]?.v;
          if (kind === 'var') {
            const field = body[c++]?.v;
            let getter = 'default', setter = 'default';
            if (body[c]?.v === '(') {
              c++;
              const accessors = [];
              while (c < body.length && body[c].v !== ')') {
                if (body[c].t === 'id') accessors.push(body[c].v);
                c++;
              }
              if (body[c]?.v === ')') c++;
              getter = accessors[0] || 'default';
              setter = accessors[1] || 'default';
            }
            if (body[c]?.v === ':') {
              c++;
              let typeDepth = 0;
              while (c < body.length) {
                if (body[c].v === '<') typeDepth++;
                else if (body[c].v === '>' && typeDepth > 0) typeDepth--;
                if (typeDepth === 0 && ['=', ';'].includes(body[c].v)) break;
                c++;
              }
            }
            while (c < body.length && !['=', ';'].includes(body[c].v)) c++;
            const expr = [];
            if (body[c]?.v === '=') {
              c++;
              while (c < body.length && body[c].v !== ';') expr.push(body[c++]);
            }
            if (body[c]?.v === ';') c++;
            if (getter !== 'default' || setter !== 'default') {
              const backing = `_${field}`;
              const getterMethod = getter === 'get' ? `get_${field}` : getter;
              const setterMethod = setter === 'set' ? `set_${field}` : setter;
              members.push(backing + (expr.length ? ' = ' + formatTokens(expr) : '') + ';');
              if (getter === 'default') members.push(`get ${field}() { return this.${backing}; }`);
              else if (getter.startsWith('get')) members.push(`get ${field}() { return this.${getterMethod}(); }`);
              if (setter === 'default') members.push(`set ${field}(value) { this.${backing} = value; }`);
              else if (setter.startsWith('set')) members.push(`set ${field}(value) { this.${setterMethod} ( value ); }`);
            } else {
              members.push(field + (expr.length ? ' = ' + formatTokens(expr) : '') + ';');
            }
          } else if (kind === 'function') {
            const method = body[c++]?.v;
            if (body[c++]?.v !== '(') continue;
            const params = [];
            let d = 1;
            while (c < body.length && d) {
              const t = body[c++];
              if (t.v === '(') d++;
              else if (t.v === ')') d--;
              if (d) params.push(t);
            }
            while (c < body.length && body[c].v !== '{') c++;
            c++;
            const statements = [];
            d = 1;
            while (c < body.length && d) {
              const t = body[c++];
              if (t.v === '{') d++;
              else if (t.v === '}') d--;
              if (d) statements.push(t);
            }
            const locals = new Set(params.filter((t, n) => t.t === 'id' && (n === 0 || params[n - 1].v === ',')).map(t => t.v));
            for (let n = 0; n < statements.length; n++) if (statements[n].v === 'var') locals.add(statements[n + 1]?.v);
            const qualified = [];
            for (let n = 0; n < statements.length; n++) {
              const t = statements[n];
              const setterField = method?.startsWith('set_') ? method.slice(4) : null;
              if (setterField && t.t === 'id' && t.v === setterField && statements[n - 1]?.v !== '.') {
                qualified.push({ t: 'id', v: '_' + setterField });
                continue;
              }
              const isKey = statements[n + 1]?.v === ':' && ['{', ','].includes(statements[n - 1]?.v);
              if (t.t === 'id' && fields.has(t.v) && !locals.has(t.v) && statements[n - 1]?.v !== '.' && !isKey) {
                qualified.push({ t: 'id', v: 'this' }, { t: 'op', v: '.' });
              }
              qualified.push(t);
            }
            members.push((method === 'new' ? 'constructor' : method) + '(' + formatTokens(stripParameterTypes(params)) + ') { ' + convertBlock(qualified) + ' }');
          }
        }
        out.push('class ' + name + (parent.length ? ' extends ' + formatTokens(parent) : '') + ' { ' + members.join(' ') + ' }');
        continue;
      }
      if (k.t === 'id' && (k.v === 'var' || k.v === 'final')) {
        eat();
        do {
          const name = eat();
          if (!name || name.t !== 'id') break;
          skipTypeAnnotation();
          const expr = match('op', '=') ? readUntilDeclarationEnd() : 'null';
          out.push(`var ${name.v} = ${expr};`);
          out.push(`__env[${JSON.stringify(name.v)}] = ${name.v};`);
        } while (match('op', ','));
        match('op', ';');
        continue;
      }
      if (k.t === 'id' && k.v === 'function') {
        eat();
        const declaredName = peek()?.t === 'id' ? eat().v : '__anon_' + i;
        const fname = declaredName === 'new' ? '__hscript_new' : declaredName;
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
        const functionBody = body.startsWith('{') ? body : `{ ${body} }`;
        out.push(`function ${fname}(${params.join(', ')}) ${functionBody}`);
        out.push(`__hooks[${JSON.stringify(declaredName)}] = ${fname};`);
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

    function readUntilDeclarationEnd() {
      const buf = [];
      let depth = 0;
      while (i < toks.length) {
        const tk = peek();
        if (depth === 0 && buf.length && tk.t === 'id' && ['function', 'var', 'final', 'class', 'public'].includes(tk.v)) break;
        if (depth === 0 && tk.t === 'op' && [',', ';'].includes(tk.v)) break;
        if (tk.t === 'op' && ['(', '[', '{'].includes(tk.v)) depth++;
        if (tk.t === 'op' && [')', ']', '}'].includes(tk.v)) depth--;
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
          if (kw === 'for' && hToks[0]?.t === 'id') {
            const arrow = hToks[1]?.v === '=>' ? 1 : -1;
            const inAt = hToks.findIndex(t => t.t === 'id' && t.v === 'in');
            if (inAt >= 0 && arrow === 1 && hToks[2]?.t === 'id') {
              head = `(const [${hToks[0].v}, ${hToks[2].v}] of __entries(${formatTokens(hToks.slice(inAt + 1))})) `;
            } else if (inAt === 1) {
              const rangeAt = hToks.findIndex((t, n) => n > inAt && t.v === '...');
              const expression = rangeAt >= 0
                ? `__range(${formatTokens(hToks.slice(inAt + 1, rangeAt))}, ${formatTokens(hToks.slice(rangeAt + 1))})`
                : `__iter(${formatTokens(hToks.slice(inAt + 1))})`;
              head = `(const ${hToks[0].v} of ${expression}) `;
            }
          }
          if (!head) head = '(' + formatTokens(hToks) + ') ';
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
      function ifExpression(tokens) {
        if (tokens[0]?.v !== 'if' || tokens[1]?.v !== '(') return null;
        let close = 2, depth = 1;
        for (; close < tokens.length && depth; close++) {
          if (tokens[close].v === '(') depth++;
          else if (tokens[close].v === ')') depth--;
        }
        let otherwise = close, p = 0, b = 0, c = 0;
        for (; otherwise < tokens.length; otherwise++) {
          const v = tokens[otherwise].v;
          if (!p && !b && !c && v === 'else') break;
          if (!p && !b && !c && [';', ','].includes(v)) return null;
          if (v === '(') p++; else if (v === ')') { if (!p) return null; p--; }
          else if (v === '[') b++; else if (v === ']') { if (!b) return null; b--; }
          else if (v === '{') c++; else if (v === '}') { if (!c) return null; c--; }
        }
        if (tokens[otherwise]?.v !== 'else') return null;
        return `(${formatTokens(tokens.slice(2, close - 1))} ? ${formatTokens(tokens.slice(close, otherwise))} : ${formatTokens(tokens.slice(otherwise + 1))})`;
      }
      let j = 0;
      while (j < blockToks.length) {
        const tk = blockToks[j];
        if (tk.v === '[') {
          let end = j + 1, depth = 1, arrow = false;
          for (; end < blockToks.length && depth; end++) {
            const v = blockToks[end].v;
            if (v === '[' || v === '(' || v === '{') depth++;
            else if (v === ']' || v === ')' || v === '}') depth--;
            else if (v === '=>' && depth === 1) arrow = true;
          }
          if (!depth && blockToks[j + 1]?.v === 'for' && blockToks[j + 2]?.v === '(') {
            const loopClose = blockToks.findIndex((t, n) => n > j + 2 && t.v === ')');
            const loop = blockToks.slice(j + 3, loopClose);
            const inAt = loop.findIndex(t => t.v === 'in');
            const iterName = loop[0]?.v;
            if (inAt === 1 && loop[0]?.t === 'id') {
              let projectAt = loopClose + 1;
              let predicate = 'true';
              if (blockToks[projectAt]?.v === 'if') {
                projectAt++;
                if (blockToks[projectAt]?.v === '(') {
                  let pEnd = projectAt + 1, pDepth = 1;
                  for (; pEnd < end - 1 && pDepth; pEnd++) {
                    if (blockToks[pEnd].v === '(') pDepth++;
                    else if (blockToks[pEnd].v === ')') pDepth--;
                  }
                  predicate = formatTokens(blockToks.slice(projectAt + 1, pEnd - 1));
                  projectAt = pEnd;
                } else {
                  const pStart = projectAt;
                  while (projectAt < end - 1 && blockToks[projectAt].v !== '=>') projectAt++;
                  predicate = formatTokens(blockToks.slice(pStart, projectAt));
                }
              }
              const projection = formatTokens(blockToks.slice(projectAt, end - 1));
              res.push(`__comprehend(${formatTokens(loop.slice(inAt + 1))}, ${iterName} => (${predicate}), ${iterName} => (${projection || iterName}))`);
              j = end;
              continue;
            }
          }
          if (arrow && !depth) {
            const pairs = [];
            let start = j + 1, sep = -1, nested = 0;
            for (let p = start; p < end; p++) {
              const v = blockToks[p].v;
              if (p === end - 1 || (v === ',' && nested === 0)) {
                if (sep >= start) pairs.push('[' + convertBlock(blockToks.slice(start, sep)) + ']: ' + convertBlock(blockToks.slice(sep + 1, p)));
                start = p + 1; sep = -1;
              } else if (v === '=>' && nested === 0) sep = p;
              else if (['[', '(', '{'].includes(v)) nested++;
              else if ([']', ')', '}'].includes(v)) nested--;
            }
            res.push('({ ' + pairs.join(', ') + ' })');
            j = end;
            continue;
          }
        }
        if (tk.v === 'new' && blockToks[j + 1]?.t === 'id' && blockToks[j + 2]?.v === '<') {
          let k = j + 3, genericDepth = 1;
          for (; k < blockToks.length && genericDepth; k++) {
            if (blockToks[k].v === '<') genericDepth++;
            else if (blockToks[k].v === '>') genericDepth--;
          }
          if (!genericDepth) {
            res.push('new', blockToks[j + 1].v);
            j = k;
            continue;
          }
        }
        if (tk.v === 'function' && (blockToks[j + 1]?.v === '(' || (blockToks[j + 1]?.t === 'id' && blockToks[j + 2]?.v === '('))) {
          const isNamed = blockToks[j + 1]?.t === 'id';
          const fname = isNamed ? blockToks[j + 1].v : '';
          const openIdx = isNamed ? j + 2 : j + 1;
          let close = openIdx + 1, depth = 1;
          for (; close < blockToks.length && depth; close++) {
            if (blockToks[close].v === '(') depth++;
            else if (blockToks[close].v === ')') depth--;
          }
          const paramClose = close - 1;
          // Skip optional return type annotation `: Type`
          if (blockToks[close]?.v === ':') {
            close++;
            let dp = 0;
            while (close < blockToks.length) {
              const ck = blockToks[close];
              if (ck.t === 'op' && ck.v === '<') { dp++; close++; continue; }
              if (ck.t === 'op' && ck.v === '>') { if (dp > 0) { dp--; close++; continue; } break; }
              if (dp === 0 && (ck.v === '{' || ck.v === ';' || (ck.t === 'id' && ['if', 'return', 'var', 'for', 'while', 'switch'].includes(ck.v)))) break;
              close++;
            }
          }
          const fnHead = isNamed ? `function ${fname}(` : 'function (';
          const params = formatTokens(stripParameterTypes(blockToks.slice(openIdx + 1, paramClose)));
          if (blockToks[close]?.v === 'if') {
            let end = close, braces = 0, parens = 0;
            for (; end < blockToks.length; end++) {
              const v = blockToks[end].v;
              if (v === '(') parens++;
              else if (v === ')') parens--;
              else if (v === '{') braces++;
              else if (v === '}') braces--;
              else if (v === ';' && !parens && !braces) break;
            }
            res.push(fnHead + params + ') { ' +
              convertBlock(blockToks.slice(close, end)) + '; }');
            j = end;
            continue;
          }
          if (blockToks[close]?.v === '{') {
            let end = close + 1, braces = 1;
            for (; end < blockToks.length && braces; end++) {
              if (blockToks[end].v === '{') braces++;
              else if (blockToks[end].v === '}') braces--;
            }
            res.push(fnHead + params + ') { ' + convertBlock(blockToks.slice(close + 1, end - 1)) + ' }');
            j = end;
            if (blockToks[j]?.t === 'id' && ['if', 'for', 'while', 'switch', 'var', 'return'].includes(blockToks[j].v)) {
              res.push(';');
            }
            continue;
          }
          let end = close, parens = 0, brackets = 0, braces = 0;
          for (; end < blockToks.length; end++) {
            const v = blockToks[end].v;
            if (!parens && !brackets && !braces && [',', ';', ')', ']', '}'].includes(v)) break;
            if (v === '(') parens++;
            else if (v === ')') { if (!parens) break; parens--; }
            else if (v === '[') brackets++;
            else if (v === ']') { if (!brackets) break; brackets--; }
            else if (v === '{') braces++;
            else if (v === '}') { if (!braces) break; braces--; }
          }
          const body = convertBlock(blockToks.slice(close, end));
          res.push(fnHead + params + ') { ' + (/^\s*(?:return|throw|if|for|while|switch|var|const|let)\b/.test(body) ? body : 'return ' + body) + '; }');
          j = end;
          continue;
        }
        if (tk.t === 'id' && blockToks[j - 1]?.v !== '.' && blockToks[j + 1]?.v === '.' && blockToks[j + 3]?.v === '(' &&
            ['remove', 'contains'].includes(blockToks[j + 2]?.v)) {
          const method = blockToks[j + 2].v;
          res.push(`${method === 'remove' ? '__remove' : '__contains'}(${tk.v},`);
          j += 4;
          continue;
        }
        // Haxe permits switch expressions on the right side of assignments.
        if (tk.t === 'id' && tk.v === 'switch' && blockToks[j + 1]?.v === '(' &&
            ['=', ':', 'return'].includes(res[res.length - 1])) {
          const returns = res[res.length - 1] === 'return';
          if (returns) res.pop();
          j += 2;
          const subject = [];
          let depth = 1;
          while (j < blockToks.length && depth) {
            const token = blockToks[j++];
            if (token.v === '(') depth++;
            if (token.v === ')') depth--;
            if (depth) subject.push(token);
          }
          if (blockToks[j]?.v !== '{') { res.push('undefined'); continue; }
          j++;
          const branches = [];
          while (j < blockToks.length && blockToks[j].v !== '}') {
            const kind = blockToks[j++].v;
            if (kind !== 'case' && kind !== 'default') break;
            const label = [];
            while (j < blockToks.length && blockToks[j].v !== ':') label.push(blockToks[j++]);
            j++;
            const value = [];
            while (j < blockToks.length && ![';', '}'].includes(blockToks[j].v)) value.push(blockToks[j++]);
            if (blockToks[j]?.v === ';') j++;
            const branchValue = ifExpression(value) || formatTokens(value);
            branches.push(`${kind}${kind === 'case' ? ' ' + formatTokens(label) : ''}: return ${branchValue || 'null'};`);
          }
          if (blockToks[j]?.v === '}') j++;
          res.push(`${returns ? 'return ' : ''}(() => { switch (${formatTokens(subject)}) { ${branches.join(' ')} } })()`);
          continue;
        }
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
          const rangeAt = exprToks.findIndex((t) => t.v === '...');
          const iterable = rangeAt >= 0
            ? `__range(${formatTokens(exprToks.slice(0, rangeAt))}, ${formatTokens(exprToks.slice(rangeAt + 1))})`
            : `__iter(${formatTokens(exprToks)})`;
          res.push(`for (const ${iterVar} of ${iterable})`);
          continue;
        }
        if (tk.t === 'id' && tk.v === 'var') {
          res.push('var');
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
                if (ck.t === 'op' && (ck.v === '>' || ck.v === '>>' || ck.v === '>>>')) {
                  if (dp > 0) { dp = Math.max(0, dp - ck.v.length); j++; continue; }
                  break;
                }
                if (dp === 0 && ck.t === 'op' && ['=', ';', ',', ')'].includes(ck.v)) break;
                if (ck.t === 'id' || (ck.t === 'op' && (ck.v === '.' || ck.v === ','))) { j++; continue; }
                break;
              }
            }
          }
          continue;
        }
        if (tk.t === 'op' && tk.v === '->') {
          if (blockToks[j + 1]?.v === '{') {
            let end = j + 2, braces = 1;
            for (; end < blockToks.length && braces; end++) {
              if (blockToks[end].v === '{') braces++;
              else if (blockToks[end].v === '}') braces--;
            }
            res.push('=> { ' + convertBlock(blockToks.slice(j + 2, end - 1)) + ' }');
            j = end;
            if (blockToks[j]?.t === 'id' && ['if', 'for', 'while', 'switch', 'var', 'return'].includes(blockToks[j].v)) {
              res.push(';');
            }
            continue;
          }
          // Haxe permits an if statement as the body of an arrow function.
          if (blockToks[j + 1]?.v === 'if') {
            const start = j + 1;
            let end = start, depth = 0, opened = false;
            for (; end < blockToks.length; end++) {
              const v = blockToks[end].v;
              if (v === '{') { depth++; opened = true; }
              else if (v === '}' && opened && --depth === 0) { end++; break; }
            }
            if (opened && depth === 0) {
              res.push('=> { ' + convertBlock(blockToks.slice(start, end)) + ' }');
              j = end;
              if (blockToks[j]?.t === 'id' && ['if', 'for', 'while', 'switch', 'var', 'return'].includes(blockToks[j].v)) {
                res.push(';');
              }
              continue;
            }
            // Haxe allows a single if statement as an arrow body, e.g. `v -> if (v) finish()`.
            // Keep the entire conditional inside the callback instead of emitting invalid `v => if (...)` JS.
            let condEnd = start + 1;
            if (blockToks[condEnd]?.v === '(') {
              let parens = 1;
              condEnd++;
              while (condEnd < blockToks.length && parens) {
                if (blockToks[condEnd].v === '(') parens++;
                else if (blockToks[condEnd].v === ')') parens--;
                condEnd++;
              }
              let stmtEnd = condEnd, stmtParens = 0, brackets = 0, braces = 0;
              for (; stmtEnd < blockToks.length; stmtEnd++) {
                const v = blockToks[stmtEnd].v;
                if (!stmtParens && !brackets && !braces && [',', ';', ')', ']', '}'].includes(v)) break;
                if (v === '(') stmtParens++;
                else if (v === ')') { if (!stmtParens) break; stmtParens--; }
                else if (v === '[') brackets++;
                else if (v === ']') { if (!brackets) break; brackets--; }
                else if (v === '{') braces++;
                else if (v === '}') { if (!braces) break; braces--; }
              }
              res.push('=> { ' + convertBlock(blockToks.slice(start, stmtEnd)) + '; }');
              j = stmtEnd;
              continue;
            }
          }
          res.push('=>');
          j++;
          continue;
        }
        if (tk.t === 'id' && tk.v === 'switch' && blockToks[j + 1]?.v === '(') {
          const prev = res[res.length - 1];
          const isExprSwitch = prev && ['+', '-', '*', '/', '%', '=', '+=', '-=', '(', ',', '?', ':', 'return', '??', '||', '&&'].includes(prev);
          if (isExprSwitch) {
            let pEnd = j + 2, pDepth = 1;
            for (; pEnd < blockToks.length && pDepth; pEnd++) {
              if (blockToks[pEnd].v === '(') pDepth++;
              else if (blockToks[pEnd].v === ')') pDepth--;
            }
            if (blockToks[pEnd]?.v === '{') {
              let bEnd = pEnd + 1, bDepth = 1;
              for (; bEnd < blockToks.length && bDepth; bEnd++) {
                if (blockToks[bEnd].v === '{') bDepth++;
                else if (blockToks[bEnd].v === '}') bDepth--;
              }
              const cond = formatTokens(blockToks.slice(j + 2, pEnd - 1));
              const bodyToks = blockToks.slice(pEnd + 1, bEnd - 1);
              const cases = [];
              let k = 0;
              while (k < bodyToks.length) {
                if (bodyToks[k].t === 'id' && (bodyToks[k].v === 'case' || bodyToks[k].v === 'default')) {
                  const isDefault = bodyToks[k].v === 'default';
                  k++;
                  let colon = k;
                  while (colon < bodyToks.length && bodyToks[colon].v !== ':') colon++;
                  const label = isDefault ? 'default:' : 'case ' + formatTokens(bodyToks.slice(k, colon)) + ':';
                  let nextCase = colon + 1, d = 0;
                  while (nextCase < bodyToks.length) {
                    const v = bodyToks[nextCase].v;
                    if (v === '{' || v === '(' || v === '[') d++;
                    else if (v === '}' || v === ')' || v === ']') d--;
                    else if (d === 0 && bodyToks[nextCase].t === 'id' && (v === 'case' || v === 'default')) break;
                    nextCase++;
                  }
                  const exprStr = convertBlock(bodyToks.slice(colon + 1, nextCase)).replace(/;\s*$/, '').trim();
                  const retStmt = /^\s*(?:return|throw)\b/.test(exprStr) ? exprStr : `return ${exprStr}`;
                  cases.push(`${label} ${retStmt};`);
                  k = nextCase;
                } else {
                  k++;
                }
              }
              res.push(`(() => { switch (${cond}) { ${cases.join(' ')} } })()`);
              j = bEnd;
              continue;
            }
          }
        }
        if (tk.t === 'id' && tk.v === 'else') {
          const prev = res[res.length - 1];
          if (prev && !prev.endsWith(';') && !prev.endsWith('}') && prev !== '{') {
            res.push(';');
          }
          res.push('else');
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
        if (tk.t === 'id' && tk.v === 'is' && res.length > 0 && blockToks[j + 1]?.t === 'id') {
          const value = res.pop();
          res.push(`__isInstance(${value}, ${blockToks[j + 1].v})`);
          j += 2;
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
        // Strip inline type annotations only when the containing parentheses are arrow parameters.
        if (tk.t === 'op' && tk.v === ':' && j > 0 && blockToks[j - 1]?.t === 'id') {
          let open = j - 1, nested = 0;
          for (; open >= 0; open--) {
            if (blockToks[open].v === ')') nested++;
            else if (blockToks[open].v === '(') {
              if (!nested) break;
              nested--;
            }
          }
          let close = open + 1; nested = 0;
          for (; close < blockToks.length; close++) {
            if (blockToks[close].v === '(') nested++;
            else if (blockToks[close].v === ')') {
              if (!nested) break;
              nested--;
            }
          }
          if (open >= 0 && (blockToks[close + 1]?.v === '->' || blockToks[close + 1]?.v === '=>')) {
            j += 2;
            let genericDepth = 0;
            while (j < blockToks.length) {
              if (blockToks[j].v === '<') genericDepth++;
              else if (blockToks[j].v === '>' && genericDepth > 0) genericDepth--;
              if (genericDepth === 0 && [',', ')'].includes(blockToks[j].v)) break;
              j++;
            }
            continue;
          }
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
      return res.join(' ').replace(/\?\s+\./g, '?.').replace(/\?\s+\?/g, '??').replace(/\?\?\s+=/g, '??=');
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

  const CoolUtil = {
    bound: (value, min, max) => Math.max(min, Math.min(max, value)),
    quantize: (value, snap = 1) => snap ? Math.round(value * snap) / snap : value,
    lerpColor(a, b, t) {
      t = Math.max(0, Math.min(1, Number(t) || 0));
      let color = 0;
      for (const shift of [0, 8, 16, 24]) {
        const x = (a >>> shift) & 255, y = (b >>> shift) & 255;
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
    setGraphicSizeFloat(sprite, width, height) {
      if (sprite && typeof sprite.setGraphicSize === 'function') sprite.setGraphicSize(width, height);
    },
  };

  function publicNames(source) {
    const tokens = tokenize(source);
    const names = [];
    let depth = 0;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.v === '{') depth++;
      else if (t.v === '}') depth--;
      else if (depth === 0 && (t.v === 'public' || t.v === 'static')) {
        let j = i + 1;
        while (['public', 'static', 'inline', 'override'].includes(tokens[j]?.v)) j++;
        if (['var', 'function'].includes(tokens[j]?.v) && tokens[j + 1]?.t === 'id') names.push(tokens[j + 1].v);
      }
    }
    return [...new Set(names)];
  }

  function createRuntime(source, api = {}, sharedNames = []) {
    const ownNames = new Set(publicNames(source));
    const referenced = new Set(tokenize(source).filter(t => t.t === 'id').map(t => t.v));
    const externalNames = sharedNames.filter(k => referenced.has(k) && /^[A-Za-z_$][\w$]*$/.test(k));
    api = { ...Object.fromEntries(externalNames.map(k => [k, undefined])), ...api };
    api = { CoolUtil, ...api };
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
      const arr = Array.isArray(v) ? v : Array.isArray(v.members) ? v.members
        : Number.isSafeInteger(Number(v.length)) && Number(v.length) >= 0 ? Array.from(v) : null;
      if (arr) return Array.from({ length: arr.length }, (_, idx) => [idx, arr[idx]]);
      if (typeof v === 'object') return Object.keys(v).map(key => [key, v[key]]);
      return [];
    };
    function* range(start, end) {
      for (let i = Number(start); i < Number(end); i++) yield i;
    }
    const remove = (items, value) => {
      if (items && !Array.isArray(items) && typeof items.remove === 'function') {
        return items.remove(value, true);
      }
      const index = Array.isArray(items) ? items.indexOf(value) : -1;
      if (index < 0) return false;
      items.splice(index, 1);
      return true;
    };
    const contains = (items, value) => Array.isArray(items) && items.includes(value);
    const comprehend = (items, predicate, project) => {
      const result = [];
      for (const item of iter(items)) if (predicate(item)) result.push(project(item));
      return result;
    };
    const isInstance = (value, type) => {
      if (typeof type !== 'function') return false;
      if (type === api.FlxSprite) return Boolean(value?._isFlxSprite || value?._rawSprite);
      return value instanceof type;
    };

    // Stage sprite names may contain spaces, punctuation or start with digits.
    // They remain accessible through the API, but cannot be function parameters.
    const scopeKeys = Object.keys(api).filter(k => /^[A-Za-z_$][\w$]*$/.test(k) &&
      !/^(?:arguments|eval|await|yield|class|const|let|var|function|default|import|export|new|this|super|return|if|else|for|while|switch|case|break|continue|try|catch|finally|throw|delete|typeof|void|in|instanceof|true|false|null|static|enum|extends|implements|interface|package|private|protected|public|with|debugger|do)$/.test(k));
    const scopeVals = scopeKeys.map((k) => api[k]);
    const syncKeys = scopeKeys.filter(k => ['health', 'songScore', 'accuracy', 'misses', 'combo', 'maxHealth', 'curCameraTarget',
      'accuracyPressedNotes', 'validScore', 'hits', 'endingSong', 'canPause',
      'curStep', 'curBeat', 'curSection', 'curBpm', 'curSelected', 'camHUD2', 'whitebg', 'startedCountdown', 'introLength', 'doIconBop',
      'defaultCamZoom', 'defaultHudZoom', 'camZoomingInterval', 'camZoomingStrength',
      'strumLineDadZoom', 'strumLineBfZoom', 'strumLineGfZoom', 'forceInstantCamZoom'].includes(k) || externalNames.includes(k));
    const exportCode = [...ownNames].filter(k => /^[A-Za-z_$][\w$]*$/.test(k))
      .map(k => `Object.defineProperty(__exports, ${JSON.stringify(k)}, { enumerable: true, get: () => ${k} });`).join('\n');
    const syncCode = ' __hooks.__sync = function(v) {' +
      syncKeys.map(k => 'if (Object.prototype.hasOwnProperty.call(v, "' + k + '")) ' + k + ' = v["' + k + '"];').join('') +
      '}; __hooks.__state = function() { return {' + syncKeys.join(',') + '}; };';

    let compileError = null;
    const exports = {};
    try {
      const wrapped = new Function(
        '__env', '__hooks', '__iter', '__entries', '__range', '__remove', '__contains', '__isInstance', '__comprehend', '__exports', ...scopeKeys,
        `${syncCode}\ntry {\n${js}\n${exportCode}\n} catch (__e) { console.warn('[HScript init]', __e && __e.message ? __e.message : __e); }`
      );
      wrapped(env, hooks, iter, entries, range, remove, contains, isInstance, comprehend, exports, ...scopeVals);
    } catch (e) {
      compileError = e;
      console.warn('[HScript compile]', e?.message || e);
    }

    const reported = new Set();
    return {
      ok: !compileError,
      error: compileError,
      hooks,
      env,
      exports,
      publicKeys: externalNames,
      lastError: null,
      sync(values) { hooks.__sync?.(values); },
      state() { return hooks.__state?.() || {}; },
      call(name, ...args) {
        this.lastError = null;
        const fn = hooks[name];
        if (typeof fn !== 'function') return undefined;
        try {
          return fn(...args);
        } catch (e) {
          this.lastError = e;
          const message = String(e?.message || e);
          const key = name + ':' + message;
          if (!reported.has(key)) {
            reported.add(key);
            console.warn(`[HScript ${name}]`, message, this.scriptName || '', e?.stack || '');
          }
          return undefined;
        }
      },
    };
  }

  window.FangHScript = {
    createRuntime,
    transpileToJs,
    tokenize,
    publicNames,
  };
})();
