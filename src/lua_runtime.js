/* ==========================================================================
   FANG & FUNK — PsychEngine Lua 5.1-Compatible Runtime (Pure JS, Sandboxed)
   Full statement & expression support matching PsychEngine PC mod scripts:
     • Variables (local & global scoping matching real Lua)
     • Functions & return values
     • Multi-line and single-line if / elseif / else / end
     • Numeric for i = start, stop[, step] do ... end
     • while cond do ... end
     • Full operator precedence:
         or -> and -> == ~= <= >= < > -> .. -> + - -> * / % -> not - #
     • math.* standard library & tostring/tonumber/print
   ========================================================================== */

(function () {
  class PsychLuaRuntime {
    constructor(host) {
      this.host = host;
      this.env = Object.create(null);
      this.funcs = new Map();
    }

    loadScript(code, scriptName = 'script.lua') {
      if (!code || typeof code !== 'string') return;
      this.closed = false;
      try {
        const lines = this._preprocess(code);
        const ast = this._parseBlock(lines, 0, true).stmts;
        this._execBlock(ast, this.env);
      } catch (err) {
        if (err?.__isClose) return;
        console.warn(`[Lua] Error parsing ${scriptName}:`, err.message);
      }
    }

    call(funcName, ...args) {
      if (this.closed || !this.funcs.has(funcName)) return undefined;
      const fn = this.funcs.get(funcName);
      const localEnv = Object.create(this.env);
      fn.params.forEach((p, i) => {
        localEnv[p] = args[i];
      });
      try {
        this._execBlock(fn.body, localEnv);
      } catch (err) {
        if (err?.__isClose) return undefined;
        if (err && err.__isReturn) return err.value;
        console.warn(`[Lua] Error in ${funcName}:`, err.message);
      }
      return undefined;
    }

    // ---- Preprocessing: strip comments & trailing semicolons ----
    _preprocess(code) {
      const rawLines = code.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
      const out = [];
      let inBlockComment = false;

      for (let line of rawLines) {
        if (inBlockComment) {
          const endIdx = line.indexOf(']]');
          if (endIdx >= 0) {
            line = line.slice(endIdx + 2);
            inBlockComment = false;
          } else continue;
        }
        let blockStart = line.indexOf('--[[');
        if (blockStart >= 0 && !this._inStringAt(line, blockStart)) {
          const blockEnd = line.indexOf(']]', blockStart + 4);
          if (blockEnd >= 0) line = line.slice(0, blockStart) + line.slice(blockEnd + 2);
          else {
            line = line.slice(0, blockStart);
            inBlockComment = true;
          }
        }
        const commentIdx = this._findOutsideStrings(line, '--');
        if (commentIdx >= 0) line = line.slice(0, commentIdx);
        line = line.trim();
        if (!line) continue;
        if (line.endsWith(';')) line = line.slice(0, -1).trim();
        if (line) out.push(line);
      }
      return out;
    }

    _inStringAt(str, pos) {
      let quote = null;
      for (let i = 0; i < pos; i++) {
        const ch = str[i];
        if (quote) {
          if (ch === '\\') i++;
          else if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") quote = ch;
      }
      return Boolean(quote);
    }

    _findOutsideStrings(str, needle) {
      let quote = null;
      for (let i = 0; i <= str.length - needle.length; i++) {
        const ch = str[i];
        if (quote) {
          if (ch === '\\') i++;
          else if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (str.startsWith(needle, i)) return i;
      }
      return -1;
    }

    // ---- Statement Block Parser ----
    _parseBlock(lines, startIdx, isRoot = false) {
      const stmts = [];
      let i = startIdx;

      while (i < lines.length) {
        const line = lines[i];
        if (!isRoot && (line === 'end' || line === 'else' || line.startsWith('elseif '))) {
          return { stmts, nextIdx: i, stopWord: line };
        }

        // Single-line: if <cond> then <stmt> end
        let m = line.match(/^if\s+(.+?)\s+then\s+(.+?)\s+end\s*$/);
        if (m) {
          const inner = this._parseBlock([m[2].trim()], 0, true).stmts;
          stmts.push({ type: 'if', branches: [{ cond: m[1], body: inner }], elseBody: [] });
          i++;
          continue;
        }

        // function foo(a, b)
        m = line.match(/^function\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*$/);
        if (m) {
          const name = m[1];
          const params = m[2].split(',').map((s) => s.trim()).filter(Boolean);
          const bodyRes = this._parseBlock(lines, i + 1, false);
          stmts.push({ type: 'funcDef', name, params, body: bodyRes.stmts });
          i = bodyRes.nextIdx + 1;
          continue;
        }

        // Numeric for: for i = start, stop[, step] do
        m = line.match(/^for\s+([A-Za-z_]\w*)\s*=\s*(.+?)(?:\s+do)?\s*$/);
        if (m && (line.endsWith(' do') || lines[i + 1] === 'do')) {
          const varName = m[1];
          const rangeParts = this._splitArgs(m[2].replace(/\s+do$/, ''));
          const startBody = line.endsWith(' do') ? i + 1 : i + 2;
          const bodyRes = this._parseBlock(lines, startBody, false);
          stmts.push({
            type: 'forNum',
            varName,
            startExpr: rangeParts[0] || '0',
            stopExpr: rangeParts[1] || '0',
            stepExpr: rangeParts[2] || '1',
            body: bodyRes.stmts,
          });
          i = bodyRes.nextIdx + 1;
          continue;
        }

        // while <cond> do
        m = line.match(/^while\s+(.+)\s+do\s*$/);
        if (m) {
          const bodyRes = this._parseBlock(lines, i + 1, false);
          stmts.push({ type: 'while', cond: m[1], body: bodyRes.stmts });
          i = bodyRes.nextIdx + 1;
          continue;
        }

        // Multi-line if <cond> then
        m = line.match(/^if\s+(.+)\s+then\s*$/);
        if (m) {
          const branches = [];
          let cond = m[1];
          let cur = i + 1;
          let elseBody = [];
          while (cur < lines.length) {
            const res = this._parseBlock(lines, cur, false);
            branches.push({ cond, body: res.stmts });
            cur = res.nextIdx;
            if (res.stopWord === 'end') {
              cur++;
              break;
            } else if (res.stopWord === 'else') {
              const elseRes = this._parseBlock(lines, cur + 1, false);
              elseBody = elseRes.stmts;
              cur = elseRes.nextIdx + 1;
              break;
            } else if (res.stopWord && res.stopWord.startsWith('elseif ')) {
              const em = res.stopWord.match(/^elseif\s+(.+)\s+then\s*$/);
              cond = em ? em[1] : 'false';
              cur++;
            } else {
              break;
            }
          }
          stmts.push({ type: 'if', branches, elseBody });
          i = cur;
          continue;
        }

        if (line === 'do' || line === 'end') { i++; continue; }

        if (line === 'break') {
          stmts.push({ type: 'break' });
          i++;
          continue;
        }

        if (line === 'return' || line.startsWith('return ')) {
          const expr = line.slice(6).trim();
          stmts.push({ type: 'return', expr });
          i++;
          continue;
        }

        // local x = expr or x = expr
        const eqIdx = this._findAssignEq(line);
        if (eqIdx > 0) {
          const rawLhs = line.slice(0, eqIdx).trim();
          const isLocal = /^local\s+/.test(rawLhs);
          const lhs = rawLhs.replace(/^local\s+/, '').trim();
          const rhs = line.slice(eqIdx + 1).trim();
          stmts.push({ type: 'assign', lhs, rhs, isLocal });
          i++;
          continue;
        }

        stmts.push({ type: 'expr', expr: line });
        i++;
      }
      return { stmts, nextIdx: i, stopWord: null };
    }

    _findAssignEq(line) {
      let quote = null, parens = 0;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (quote) {
          if (ch === '\\') i++;
          else if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '(') parens++;
        else if (ch === ')') parens--;
        else if (ch === '=' && parens === 0) {
          const prev = line[i - 1] || '';
          const next = line[i + 1] || '';
          if (prev !== '=' && prev !== '~' && prev !== '<' && prev !== '>' && next !== '=') return i;
        }
      }
      return -1;
    }

    // ---- Execution ----
    _execBlock(stmts, env) {
      for (const s of stmts) {
        if (this.closed) return;
        if (s.type === 'funcDef') {
          this.funcs.set(s.name, { params: s.params, body: s.body });
        } else if (s.type === 'assign') {
          if (/^[A-Za-z_]\w*$/.test(s.lhs)) {
            const val = this._evalExpr(s.rhs, env);
            if (s.isLocal || Object.prototype.hasOwnProperty.call(env, s.lhs)) {
              env[s.lhs] = val;
            } else {
              this.env[s.lhs] = val;
            }
          }
        } else if (s.type === 'if') {
          let matched = false;
          for (const br of s.branches) {
            if (this._isTruthy(this._evalExpr(br.cond, env))) {
              this._execBlock(br.body, env);
              matched = true;
              break;
            }
          }
          if (!matched && s.elseBody.length) this._execBlock(s.elseBody, env);
        } else if (s.type === 'forNum') {
          const start = Number(this._evalExpr(s.startExpr, env)) || 0;
          const stop = Number(this._evalExpr(s.stopExpr, env)) || 0;
          const step = Number(this._evalExpr(s.stepExpr, env)) || 1;
          if (step === 0) continue;
          const loopEnv = Object.create(env);
          let guard = 0;
          for (let v = start; step > 0 ? v <= stop : v >= stop; v += step) {
            if (++guard > 2000) break;
            loopEnv[s.varName] = v;
            try {
              this._execBlock(s.body, loopEnv);
            } catch (err) {
              if (err && err.__isBreak) break;
              throw err;
            }
          }
        } else if (s.type === 'while') {
          let guard = 0;
          while (this._isTruthy(this._evalExpr(s.cond, env))) {
            if (++guard > 2000) break;
            try {
              this._execBlock(s.body, env);
            } catch (err) {
              if (err && err.__isBreak) break;
              throw err;
            }
          }
        } else if (s.type === 'break') {
          throw { __isBreak: true };
        } else if (s.type === 'return') {
          throw { __isReturn: true, value: s.expr ? this._evalExpr(s.expr, env) : undefined };
        } else if (s.type === 'expr') {
          this._evalExpr(s.expr, env);
        }
      }
    }

    _isTruthy(v) {
      return v !== false && v !== null && v !== undefined;
    }

    // ---- Expression Evaluator (Exact Lua Precedence) ----
    _evalExpr(expr, env) {
      let s = String(expr || '').trim();
      if (!s) return undefined;
      if (s.endsWith(';')) s = s.slice(0, -1).trim();

      while (s.startsWith('(') && s.endsWith(')') && this._matchingParenEnd(s, 0) === s.length - 1) {
        s = s.slice(1, -1).trim();
      }

      // 1. or
      let idx = this._findTopLevelKeyword(s, 'or');
      if (idx >= 0) {
        const left = this._evalExpr(s.slice(0, idx), env);
        return this._isTruthy(left) ? left : this._evalExpr(s.slice(idx + 2), env);
      }
      // 2. and
      idx = this._findTopLevelKeyword(s, 'and');
      if (idx >= 0) {
        const left = this._evalExpr(s.slice(0, idx), env);
        return this._isTruthy(left) ? this._evalExpr(s.slice(idx + 3), env) : left;
      }
      // 3. comparisons
      const ops = ['==', '~=', '<=', '>=', '<', '>'];
      for (const op of ops) {
        const oi = this._findTopLevelOp(s, op);
        if (oi >= 0) {
          const l = this._evalExpr(s.slice(0, oi), env);
          const r = this._evalExpr(s.slice(oi + op.length), env);
          if (op === '==') return l == r;
          if (op === '~=') return l != r;
          if (op === '<=') return Number(l) <= Number(r);
          if (op === '>=') return Number(l) >= Number(r);
          if (op === '<') return Number(l) < Number(r);
          if (op === '>') return Number(l) > Number(r);
        }
      }
      // 4. concat ..
      idx = this._findTopLevelOp(s, '..');
      if (idx >= 0) {
        const l = this._evalExpr(s.slice(0, idx), env);
        const r = this._evalExpr(s.slice(idx + 2), env);
        return String(l ?? '') + String(r ?? '');
      }
      // 5. + -
      idx = this._findTopLevelAddSub(s);
      if (idx > 0) {
        const op = s[idx];
        const l = Number(this._evalExpr(s.slice(0, idx), env)) || 0;
        const r = Number(this._evalExpr(s.slice(idx + 1), env)) || 0;
        return op === '+' ? l + r : l - r;
      }
      // 6. * / %
      idx = this._findTopLevelMulDivMod(s);
      if (idx > 0) {
        const op = s[idx];
        const l = Number(this._evalExpr(s.slice(0, idx), env)) || 0;
        const r = Number(this._evalExpr(s.slice(idx + 1), env)) || 0;
        if (op === '*') return l * r;
        if (op === '/') return r === 0 ? 0 : l / r;
        return r === 0 ? 0 : l % r;
      }
      // 7. unary not / - / #
      if (s.startsWith('not ')) return !this._isTruthy(this._evalExpr(s.slice(4), env));
      if (s.startsWith('-') && !s.startsWith('--')) return -(Number(this._evalExpr(s.slice(1), env)) || 0);
      if (s.startsWith('#')) {
        const v = this._evalExpr(s.slice(1), env);
        return typeof v === 'string' || Array.isArray(v) ? v.length : 0;
      }

      // Literals
      if (s === 'math.pi') return Math.PI;
      if (s === 'true') return true;
      if (s === 'false') return false;
      if (s === 'nil') return null;
      if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
        return s.slice(1, -1);
      }
      if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);

      // Function call
      const callMatch = s.match(/^([A-Za-z_][\w.]*)\s*\(([\s\S]*)\)$/);
      if (callMatch && this._matchingParenEnd(s, s.indexOf('(')) === s.length - 1) {
        const fnName = callMatch[1];
        const args = this._splitArgs(callMatch[2]).map((a) => this._evalExpr(a, env));
        return this._callBuiltinOrUser(fnName, args);
      }

      // Variable lookup
      if (/^[A-Za-z_]\w*$/.test(s)) {
        if (Object.prototype.hasOwnProperty.call(env, s)) return env[s];
        if (s in this.env) return this.env[s];
        const dyn = this.host.getVar ? this.host.getVar(s) : undefined;
        if (dyn !== undefined) return dyn;
        return s; // unquoted easing names like bounceOut / quadInOut
      }

      return undefined;
    }

    _matchingParenEnd(s, openIdx) {
      let depth = 0, quote = null;
      for (let i = openIdx; i < s.length; i++) {
        const ch = s[i];
        if (quote) {
          if (ch === '\\') i++;
          else if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '(') depth++;
        else if (ch === ')') {
          depth--;
          if (depth === 0) return i;
        }
      }
      return -1;
    }

    _splitArgs(argStr) {
      if (!argStr.trim()) return [];
      const args = [];
      let cur = '', depth = 0, quote = null;
      for (let i = 0; i < argStr.length; i++) {
        const ch = argStr[i];
        if (quote) {
          cur += ch;
          if (ch === '\\' && i + 1 < argStr.length) cur += argStr[++i];
          else if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") { quote = ch; cur += ch; }
        else if (ch === '(') { depth++; cur += ch; }
        else if (ch === ')') { depth--; cur += ch; }
        else if (ch === ',' && depth === 0) { args.push(cur.trim()); cur = ''; }
        else cur += ch;
      }
      if (cur.trim()) args.push(cur.trim());
      return args;
    }

    _findTopLevelKeyword(s, kw) {
      let depth = 0, quote = null;
      for (let i = 0; i <= s.length - kw.length; i++) {
        const ch = s[i];
        if (quote) {
          if (ch === '\\') i++;
          else if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '(') depth++;
        else if (ch === ')') depth--;
        else if (depth === 0 && s.startsWith(kw, i)) {
          const prev = s[i - 1] || ' ';
          const next = s[i + kw.length] || ' ';
          if (!/[A-Za-z0-9_]/.test(prev) && !/[A-Za-z0-9_]/.test(next)) return i;
        }
      }
      return -1;
    }

    _findTopLevelOp(s, op) {
      let depth = 0, quote = null;
      for (let i = 0; i <= s.length - op.length; i++) {
        const ch = s[i];
        if (quote) {
          if (ch === '\\') i++;
          else if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '(') depth++;
        else if (ch === ')') depth--;
        else if (depth === 0 && s.startsWith(op, i)) {
          if ((op === '<' || op === '>') && s[i + 1] === '=') continue;
          return i;
        }
      }
      return -1;
    }

    _findTopLevelAddSub(s) {
      let depth = 0, quote = null;
      for (let i = s.length - 1; i > 0; i--) {
        const ch = s[i];
        if (quote) {
          if (ch === quote && s[i - 1] !== '\\') quote = null;
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === ')') depth++;
        else if (ch === '(') depth--;
        else if (depth === 0 && (ch === '+' || ch === '-')) {
          const prev = s.slice(0, i).trim();
          const lastCh = prev[prev.length - 1] || '';
          if (lastCh && !['+', '-', '*', '/', '%', '=', ',', '(', '<', '>', '~'].includes(lastCh)) {
            return i;
          }
        }
      }
      return -1;
    }

    _findTopLevelMulDivMod(s) {
      let depth = 0, quote = null;
      for (let i = s.length - 1; i > 0; i--) {
        const ch = s[i];
        if (quote) {
          if (ch === quote && s[i - 1] !== '\\') quote = null;
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === ')') depth++;
        else if (ch === '(') depth--;
        else if (depth === 0 && (ch === '*' || ch === '/' || ch === '%')) {
          return i;
        }
      }
      return -1;
    }

    _callBuiltinOrUser(name, args) {
      if (this.funcs.has(name)) return this.call(name, ...args);
      if (name === 'close') {
        this.closed = true;
        throw { __isClose: true };
      }
      if (name === 'tostring') return String(args[0] ?? '');
      if (name === 'getColorFromHex') {
        const hex = String(args[0] || '').replace(/^#|^0x/i, '');
        if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) return 0xffffffff;
        return (parseInt(hex.length === 6 ? 'ff' + hex : hex, 16) >>> 0);
      }
      if (name === 'tonumber') return Number(args[0]) || 0;
      if (name === 'print') return undefined;
      if (name.startsWith('math.')) {
        const mfn = name.slice(5);
        const a = Number(args[0]) || 0;
        const b = Number(args[1]) || 0;
        if (mfn === 'sin') return Math.sin(a);
        if (mfn === 'cos') return Math.cos(a);
        if (mfn === 'abs') return Math.abs(a);
        if (mfn === 'floor') return Math.floor(a);
        if (mfn === 'ceil') return Math.ceil(a);
        if (mfn === 'sqrt') return Math.sqrt(Math.max(0, a));
        if (mfn === 'min') return Math.min(...args.map((x) => Number(x) || 0));
        if (mfn === 'max') return Math.max(...args.map((x) => Number(x) || 0));
        if (mfn === 'random') {
          if (args.length === 0) return Math.random();
          if (args.length === 1) return Math.floor(Math.random() * a) + 1;
          return Math.floor(Math.random() * (b - a + 1)) + a;
        }
      }
      if (this.host.callApi) return this.host.callApi(name, args);
      return undefined;
    }
  }

  window.FangLua = PsychLuaRuntime;
})();
