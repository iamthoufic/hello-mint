// sed and awk, plus POSIX regex conversion.
const CLS = { digit: '0-9', alpha: 'a-zA-Z', upper: 'A-Z', lower: 'a-z', alnum: 'a-zA-Z0-9', space: '\\s', punct: '!-\\/:-@\\[-`{-~' };
export function toRe(p, ere) {
  let r = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '[') {
      let j = i + 1, s = '['; if (p[j] === '^') { s += '^'; j++; } if (p[j] === ']') { s += '\\]'; j++; }
      for (; j < p.length && p[j] !== ']'; j++) { const m = /^\[:(\w+):\]/.exec(p.slice(j)); if (m) { s += CLS[m[1]] || ''; j += m[0].length - 1; } else s += p[j] === '\\' ? '\\\\' : p[j] === '[' ? '\\[' : p[j]; }
      if (j >= p.length) { r += '\\['; continue; } r += s + ']'; i = j;
    } else if (c === '\\') { const n = p[++i]; if (!ere && '(){}|+?'.includes(n)) r += n; else if (n === '<' || n === '>') r += '\\b'; else r += '\\' + (n ?? '\\'); }
    else if (!ere && '(){}|+?'.includes(c)) r += '\\' + c;
    else if (c === '*' && (i === 0 || (!ere && r === '^'))) r += '\\*';
    else r += c;
  }
  return r;
}

export async function sed(c, inputs, opts) {
  const o = opts(c.args.map(a => a.startsWith('-i') && a.length > 2 ? '-i' : a), 'e:', { quiet: 'n', silent: 'n', 'in-place': 'i', 'regexp-extended': 'E', expression: 'e' }), ere = o.E || o.r;
  const src = c.args.flatMap((a, i) => a === '-e' ? [c.args[i + 1]] : []).join('\n') || o.e || o._.shift(); if (src == null) { c.err('Usage: sed [OPTION]... {script} [input-file]...\n'); return 1; }
  let i = 0; const S = src;
  const delim = d => { let s = ''; while (i < S.length && S[i] !== d) { if (S[i] === '\\' && S[i + 1] === d) { s += d; i += 2; } else if (S[i] === '\\') { s += S[i] + (S[i + 1] ?? ''); i += 2; } else s += S[i++]; } if (S[i] !== d) throw new Error(`-e expression #1, char ${S.length}: unterminated command`); i++; return s; };
  const addr = () => { let m; if ((m = /^\d+/.exec(S.slice(i)))) { i += m[0].length; return +m[0]; } if (S[i] === '$') { i++; return '$'; } if (S[i] === '/') { i++; const r = new RegExp(toRe(delim('/'), ere)); return r; } return null; };
  const ws = () => { while (' \t'.includes(S[i] || 'x')) i++; };
  function prog(nested) {
    const P = [];
    for (;;) {
      while (/[\s;]/.test(S[i] || 'x')) i++; if (i >= S.length) break; if (S[i] === '}') { if (nested) { i++; break; } throw new Error("unexpected `}'"); } if (S[i] === '#') { while (i < S.length && S[i] !== '\n') i++; continue; }
      const q = { a: addr() }; if (S[i] === ',') { i++; q.b = addr(); } ws(); if (S[i] === '!') { q.not = true; i++; ws(); } q.c = S[i++];
      if (q.c === 's') { const d = S[i++]; const re = delim(d); q.to = delim(d); const f = /^[gipI0-9]*/.exec(S.slice(i))[0]; i += f.length; q.p = f.includes('p'); q.nth = +f.replace(/\D/g, '') || 0; q.g = f.includes('g'); q.re = new RegExp(toRe(re, ere), 'g' + (/i/i.test(f) ? 'i' : '')); }
      else if (q.c === 'y') { const d = S[i++]; q.from = delim(d); q.to = delim(d); }
      else if ('aic'.includes(q.c)) { ws(); if (S[i] === '\\') { i++; if (S[i] === '\n') i++; } const e = S.indexOf('\n', i); q.text = S.slice(i, e < 0 ? undefined : e); i = e < 0 ? S.length : e; }
      else if (q.c === '{') q.body = prog(true);
      else if (!'dpq=nGHhgxDPN'.includes(q.c || ' ')) throw new Error(`-e expression #1, char ${i}: unknown command: \`${q.c ?? ''}'`);
      P.push(q);
    }
    return P;
  }
  const P = prog(false); let hold = '';
  const run = text => {
    const L = text.split('\n'), end = L.at(-1) === ''; if (end) L.pop(); let out = '', quit = false; const st = new Map();
    for (let n = 0; n < L.length && !quit; n++) {
      let s = L[n], del = false; const after = [];
      const hit = a => a === '$' ? n === L.length - 1 : typeof a === 'number' ? n + 1 === a : a.test(s);
      const sel = q => { if (q.a == null) return true; if (q.b == null) return hit(q.a); if (st.get(q)) { if (typeof q.b === 'number' ? n + 1 >= q.b : hit(q.b)) st.set(q, false); return typeof q.b !== 'number' || n + 1 <= q.b; } if (hit(q.a)) { st.set(q, !(typeof q.b === 'number' && q.b <= n + 1)); return true; } return false; };
      const go = cmds => { for (const q of cmds) {
        if (sel(q) === !!q.not) continue;
        switch (q.c) {
          case 's': { let k = 0, ch = false; s = s.replace(q.re, (...m) => { k++; if (!(q.g ? k >= (q.nth || 1) : k === (q.nth || 1))) return m[0]; ch = true; const last = m.findIndex((x, j) => j && typeof x === 'number'); let up = ''; return q.to.replace(/\\([\dnt&ULE\\])|\\([^])|&|[^\\&]+/g, (t, e, lit) => { let v; if (e === 'U' || e === 'L' || e === 'E') { up = e; return ''; } if (t === '&') v = m[0]; else if (/\d/.test(e || '')) v = +e < last ? m[e] ?? '' : ''; else if (e) v = { n: '\n', t: '\t' }[e] ?? e; else v = lit ?? t; return up === 'U' ? v.toUpperCase() : up === 'L' ? v.toLowerCase() : v; }); }); if (ch && q.p) out += s + '\n'; break; }
          case 'y': s = [...s].map(x => { const k = q.from.indexOf(x); return k < 0 ? x : q.to[k]; }).join(''); break;
          case 'd': del = true; return true; case 'p': out += s + '\n'; break; case 'q': quit = true; return true; case '=': out += n + 1 + '\n'; break;
          case 'a': after.push(q.text); break; case 'i': out += q.text + '\n'; break; case 'c': out += q.text + '\n'; del = true; return true;
          case 'h': hold = s; break; case 'H': hold += '\n' + s; break; case 'g': s = hold; break; case 'G': s += '\n' + hold; break; case 'x': [s, hold] = [hold, s]; break;
          case 'N': if (n + 1 < L.length) s += '\n' + L[++n]; break; case 'n': if (!o.n) out += s + '\n'; if (n + 1 < L.length) s = L[++n]; else { del = true; return true; } break; case 'P': out += s.split('\n')[0] + '\n'; break; case 'D': del = true; return true;
          case '{': if (go(q.body)) return true;
        } } };
      go(P); if (!del && !o.n) out += s + '\n'; for (const a of after) out += a + '\n';
    }
    return end || !L.length ? out : out.replace(/\n$/, '');
  };
  if (!o.i) { let all = ''; const rc = await inputs(c, o._, d => { all += d; }); c.out(run(all)); return rc; }
  return inputs(c, o._, (d, f) => c.fs.write(c.sh.path(f), run(d), c.user));
}

/* ---------- awk ---------- */
function awkLex(s) {
  const T = []; let i = 0;
  const reOk = () => { const l = T.at(-1); return !l || (l.t === 'op' && ![')', ']', '$', '++', '--'].includes(l.v)) || l.t === 'nl' || (l.t === 'id' && ['print', 'return'].includes(l.v)); };
  while (i < s.length) {
    let m; const r = s.slice(i);
    if ((m = /^(?:[ \t\r]+|\\\n|#[^\n]*)/.exec(r))) { i += m[0].length; continue; }
    if (r[0] === '\n') { T.push({ t: 'nl', v: ';' }); i++; continue; }
    if ((m = /^"((?:\\[^]|[^"\\])*)"/.exec(r))) { T.push({ t: 'str', v: m[1].replace(/\\([^])/g, (_, x) => ({ n: '\n', t: '\t', '\\': '\\', '"': '"', '/': '/' }[x] ?? '\\' + x)) }); i += m[0].length; continue; }
    if (r[0] === '/' && reOk() && (m = /^\/((?:\\[^]|[^/\\])*)\//.exec(r))) { T.push({ t: 're', v: new RegExp(toRe(m[1].replace(/\\\//g, '/'), true)) }); i += m[0].length; continue; }
    if ((m = /^(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/i.exec(r))) { T.push({ t: 'num', v: +m[0] }); i += m[0].length; continue; }
    if ((m = /^[A-Za-z_]\w*/.exec(r))) { T.push({ t: 'id', v: m[0], call: s[i + m[0].length] === '(' }); i += m[0].length; continue; }
    if ((m = /^(?:\+\+|--|[-+*/%^=!<>]=|&&|\|\||>>|[-+*/%^!<>~?:=,;(){}[\]$|])/.exec(r))) { if (m[0] === '!' && r[1] === '~') m = ['!~']; T.push({ t: 'op', v: m[0] }); i += m[0].length; continue; }
    throw new Error(`syntax error near ${r.slice(0, 12)}`);
  }
  return T;
}
export async function awk(c, inputs, opts, printf) {
  const o = opts(c.args, 'F:v:f:'), src = o.f ? c.fs.read(c.sh.path(o.f), c.user) : o._.shift(); if (src == null) { c.err('usage: awk [-F fs][-v var=value][prog | -f progfile][file ...]\n'); return 2; }
  const T = awkLex(src); let p = 0;
  const is = v => T[p] && T[p].v === v && T[p].t !== 'str' && T[p].t !== 're', eat = v => is(v) ? (p++, true) : false, want = v => { if (!eat(v)) throw new Error(`syntax error near ${T[p]?.v ?? 'end of program'}`); }, skip = () => { while (is(';')) p++; }, nls = () => { while (T[p]?.t === 'nl') p++; };
  const V = { NR: 0, NF: 0, FS: o.F ? o.F.replace(/\\t/g, '\t') : ' ', OFS: ' ', ORS: '\n', RS: '\n', SUBSEP: '\x1c', FILENAME: '', RSTART: 0, RLENGTH: -1, FNR: 0 }, FN = {}; let scope = null, R0 = '', F = [];
  c.args.forEach((a, i) => { const x = a === '-v' ? c.args[i + 1] : a.startsWith('-v') ? a.slice(2) : null; if (x) { const [k, v] = x.split(/=([^]*)/); V[k] = strnum(v); } });
  function strnum(s) { if (typeof s !== 'string') return s; return /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i.test(s) ? Object.assign(new String(s), { n: +s }) : s; }
  const num = v => v == null ? 0 : typeof v === 'number' ? v : v.n ?? (parseFloat(v) || 0), str = v => v == null ? '' : typeof v === 'number' ? Number.isInteger(v) ? String(v) : String(+v.toPrecision(6)) : String(v), tru = v => typeof v === 'number' ? v !== 0 : v == null ? false : v.n !== undefined ? v.n !== 0 : v !== '';
  const splitF = (s, fs) => { s = str(s); if (fs === ' ') return s.trim() ? s.trim().split(/\s+/) : []; if (!s) return []; return s.split(fs instanceof RegExp ? fs : fs.length === 1 ? fs : new RegExp(toRe(fs, true))); };
  const setRec = s => { R0 = s; F = splitF(s, str(V.FS)); V.NF = F.length; }, tbl = n => scope && Object.hasOwn(scope, n) ? scope : V, re = v => v instanceof RegExp ? v : new RegExp(toRe(str(v), true));
  const get = l => l[0] === 'v' ? tbl(l[1])[l[1]] : l[0] === '$' ? (k => k === 0 ? strnum(R0) : strnum(F[k - 1] ?? ''))(num(l[1]())) : (tbl(l[1])[l[1]] ??= {})[l[2]()];
  const set = (l, v) => { if (l[0] === 'v') { tbl(l[1])[l[1]] = v; if (l[1] === 'NF') { F.length = num(v); F = Array.from(F, x => x ?? ''); R0 = F.join(str(V.OFS)); } } else if (l[0] === '$') { const k = num(l[1]()); if (!k) setRec(str(v)); else { while (F.length < k) F.push(''); F[k - 1] = str(v); V.NF = F.length; R0 = F.join(str(V.OFS)); } } else (tbl(l[1])[l[1]] ??= {})[l[2]()] = v; return v; };
  let noIn = false, noGt = false;
  const expr = () => { const a = tern(); if (a.lv && /^([-+*/%^]?=)$/.test(T[p]?.t === 'op' ? T[p].v : '')) { const op = T[p++].v, b = expr(), l = a.lv; return () => set(l, op === '=' ? b() : ar(op[0], num(get(l)), num(b()))); } return a; };
  const ar = (o, a, b) => ({ '+': a + b, '-': a - b, '*': a * b, '/': a / b, '%': a % b, '^': a ** b })[o];
  const tern = () => { const a = or(); if (eat('?')) { const b = expr(); want(':'); const d = expr(); return () => tru(a()) ? b() : d(); } return a; };
  const or = () => { let a = and(); while (eat('||')) { nls(); const l = a, r = and(); a = () => +(tru(l()) || tru(r())); } return a; };
  const and = () => { let a = inn(); while (eat('&&')) { nls(); const l = a, r = inn(); a = () => +(tru(l()) && tru(r())); } return a; };
  const inn = () => { let a = mat(); while (!noIn && T[p]?.t === 'id' && is('in')) { p++; const n = T[p++].v, l = a; a = () => +Object.hasOwn(tbl(n)[n] || {}, str(l())); } return a; };
  const mat = () => { let a = cmp(); while (is('~') || is('!~')) { const neg = T[p++].v === '!~', l = a, r = T[p]?.t === 're' ? (x => () => x)(T[p++].v) : cmp(); a = () => +(re(r()).test(str(l())) !== neg); } return a; };
  const cmp = () => { const a = cat(); if (T[p]?.t === 'op' && ['<', '<=', '==', '!=', '>', '>='].includes(T[p].v) && !(noGt && T[p].v === '>')) { const op = T[p++].v, b = cat(); return () => { let x = a(), y = b(); const N = v => v == null || typeof v === 'number' || v.n !== undefined; if (N(x) && N(y)) { x = num(x); y = num(y); } else { x = str(x); y = str(y); } return +{ '<': x < y, '<=': x <= y, '==': x === y, '!=': x !== y, '>': x > y, '>=': x >= y }[op]; }; } return a; };
  const cat = () => { let a = add(); while (T[p] && (['str', 'num', 're'].includes(T[p].t) || (T[p].t === 'id' && T[p].v !== 'in') || ['$', '(', '!', '-', '++', '--'].includes(T[p].t === 'op' ? T[p].v : ''))) { const l = a, r = add(); a = () => str(l()) + str(r()); } return a; };
  const add = () => { let a = mul(); while (is('+') || is('-')) { const op = T[p++].v, l = a, r = mul(); a = () => ar(op, num(l()), num(r())); } return a; };
  const mul = () => { let a = un(); while (is('*') || is('/') || is('%')) { const op = T[p++].v, l = a, r = un(); a = () => { const d = num(r()); if (op !== '*' && !d) throw new Error('division by zero'); return ar(op, num(l()), d); }; } return a; };
  const un = () => { if (eat('!')) { const a = un(); return () => +!tru(a()); } if (eat('-')) { const a = un(); return () => -num(a()); } if (eat('+')) { const a = un(); return () => num(a()); } return pow(); };
  const pow = () => { const a = post(); if (eat('^')) { const b = un(); return () => num(a()) ** num(b()); } return a; };
  const post = () => { if (is('++') || is('--')) { const d = T[p++].v === '++' ? 1 : -1, a = prim(); return () => set(a.lv, num(get(a.lv)) + d); } const a = prim(); if (a.lv && (is('++') || is('--'))) { const d = T[p++].v === '++' ? 1 : -1, l = a.lv; return () => { const v = num(get(l)); set(l, v + d); return v; }; } return a; };
  const lv = l => Object.assign(() => get(l), { lv: l });
  const args = () => { const a = [], n = noIn, g = noGt; noIn = noGt = false; want('('); while (!is(')')) { a.push(T[p].t === 're' ? (x => Object.assign(() => x, { re: 1 }))(T[p++].v) : expr()); eat(','); } p++; noIn = n; noGt = g; return a; };
  const B = {
    length: a => { const v = a[0] ? a[0]() : R0; return v && typeof v === 'object' && !(v instanceof String) ? Object.keys(v).length : str(v).length; }, substr: a => { const s = str(a[0]()), b = Math.round(num(a[1]())), e = a[2] ? b + Math.round(num(a[2]())) : Infinity; return s.slice(Math.max(0, b - 1), Math.max(0, e - 1)); }, index: a => str(a[0]()).indexOf(str(a[1]())) + 1, toupper: a => str(a[0]()).toUpperCase(), tolower: a => str(a[0]()).toLowerCase(), int: a => Math.trunc(num(a[0]())), sqrt: a => Math.sqrt(num(a[0]())), sin: a => Math.sin(num(a[0]())), cos: a => Math.cos(num(a[0]())), log: a => Math.log(num(a[0]())), exp: a => Math.exp(num(a[0]())), rand: () => Math.random(), srand: () => 0, systime: () => Math.floor(Date.now() / 1000),
    split: a => { const x = splitF(a[0](), a[2] ? (v => v instanceof RegExp ? v : str(v))(a[2]()) : str(V.FS)), l = a[1].lv; tbl(l[1])[l[1]] = Object.fromEntries(x.map((v, i) => [i + 1, strnum(v)])); return x.length; }, sprintf: a => printf(str(a[0]()), a.slice(1).map(f => str(f()))), match: a => { const m = re(a[1]()).exec(str(a[0]())); V.RSTART = m ? m.index + 1 : 0; V.RLENGTH = m ? m[0].length : -1; return V.RSTART; },
    sub: a => gs(a, ''), gsub: a => gs(a, 'g'),
  };
  const gs = (a, g) => { const r = new RegExp(re(a[0]()).source, g), l = a[2]?.lv || ['$', () => 0]; let n = 0; const t = str(a[1]()), s = str(get(l)).replace(r, m => { n++; return t.replace(/\\\\&|\\&|&/g, x => x === '&' ? m : '&'); }); if (n) set(l, s); return n; };
  const prim = () => {
    const t = T[p++]; if (!t) throw new Error('unexpected end of program'); if (t.t === 'num' || t.t === 'str') return () => t.v; if (t.t === 're') return () => +t.v.test(R0);
    if (t.v === '(') { const n = noIn, g = noGt; noIn = noGt = false; const a = [expr()]; while (eat(',')) a.push(expr()); want(')'); noIn = n; noGt = g; if (a.length > 1) return () => a.map(f => str(f())).join(V.SUBSEP); return () => a[0](); }
    if (t.v === '$') { const a = is('++') || is('--') ? post() : prim(); return lv(['$', a]); }
    if (t.t === 'id') { if (Object.hasOwn(B, t.v) && (is('(') || t.v === 'length')) { const a = is('(') ? args() : []; return () => B[t.v](a); } if (t.call) { const a = args(); return () => { const f = FN[t.v]; if (!f) throw new Error(`calling undefined function ${t.v}`); const s = {}; f.ps.forEach((n, i) => { s[n] = a[i] ? a[i]() : undefined; }); const old = scope; scope = s; try { f.body(); } catch (e) { if (e?.ret) return e.v; throw e; } finally { scope = old; } }; } if (eat('[')) { const a = [expr()]; while (eat(',')) a.push(expr()); want(']'); return lv(['a', t.v, () => a.map(f => str(f())).join(V.SUBSEP)]); } return lv(['v', t.v]); }
    throw new Error(`syntax error near ${t.v}`);
  };
  const outF = {}; let steps = 0; const J = k => ({ awk: k });
  const loopBody = f => { if (++steps > 2e6) throw new Error('stopped: loop ran too long'); try { f(); } catch (e) { if (e?.awk === 'break') return true; if (e?.awk !== 'continue') throw e; } };
  const simple = () => {
    if (T[p]?.t === 'id') {
      const k = T[p].v;
      if (k === 'print' || k === 'printf') { p++; noGt = true; let a = []; const end = () => !T[p] || is(';') || is('}') || is('>') || is('>>') || is('|'); if (!end()) { a.push(expr()); while (eat(',')) a.push(expr()); } noGt = false; let dest = null, ap = false; if (is('>') || is('>>')) { ap = T[p++].v === '>>'; dest = cat(); } return () => { const s = k === 'print' ? (a.length ? a.map(f => { const v = f(); return typeof v === 'string' && v.includes(V.SUBSEP) ? v.replaceAll(V.SUBSEP, str(V.OFS)) : str(v); }).join(str(V.OFS)) : R0) + str(V.ORS) : printf(str(a[0]()), a.slice(1).map(f => str(f()))); if (dest) { const f = str(dest()); (outF[f] ??= { ap, s: '' }).s += s; } else c.out(s); }; }
      if (k === 'next') { p++; return () => { throw J('next'); }; } if (k === 'exit') { p++; const e = !T[p] || is(';') || is('}') ? null : expr(); return () => { throw { awk: 'exit', n: e ? num(e()) : 0 }; }; } if (k === 'break' || k === 'continue') { p++; return () => { throw J(k); }; }
      if (k === 'return') { p++; const e = !T[p] || is(';') || is('}') ? () => '' : expr(); return () => { throw { ret: 1, v: e() }; }; } if (k === 'delete') { p++; const n = T[p++].v; if (eat('[')) { const e = expr(); want(']'); return () => { delete (tbl(n)[n] || {})[str(e())]; }; } return () => { tbl(n)[n] = {}; }; }
    }
    return expr();
  };
  const block = () => { want('{'); const s = []; skip(); while (!is('}')) { if (!T[p]) throw new Error('missing }'); s.push(stmt()); skip(); } p++; return () => { for (const f of s) f(); }; };
  const stmt = () => {
    nls(); if (is('{')) return block();
    if (T[p]?.t === 'id') {
      if (eat('if')) { want('('); const e = expr(); want(')'); const a = stmt(); const q = p; skip(); let b = null; if (eat('else')) b = stmt(); else p = q; return () => { if (tru(e())) a(); else b?.(); }; }
      if (eat('while')) { want('('); const e = expr(); want(')'); const b = is(';') ? () => {} : stmt(); return () => { while (tru(e())) if (loopBody(b)) break; }; }
      if (eat('do')) { const b = stmt(); skip(); want('while'); want('('); const e = expr(); want(')'); return () => { do if (loopBody(b)) break; while (tru(e())); }; }
      if (eat('for')) { want('('); if (T[p].t === 'id' && T[p + 1]?.v === 'in' && T[p + 3]?.v === ')') { const v = T[p].v, n = T[p + 2].v; p += 4; const b = stmt(); return () => { for (const k of Object.keys(tbl(n)[n] || {})) { set(['v', v], strnum(k)); if (loopBody(b)) break; } }; } const a = is(';') ? null : simple(); want(';'); const e = is(';') ? null : expr(); want(';'); const u = is(')') ? null : simple(); want(')'); const b = is(';') ? () => {} : stmt(); return () => { for (a?.(); !e || tru(e()); u?.()) if (loopBody(b)) break; }; }
    }
    return simple();
  };
  const rules = [], beg = [], end = [];
  for (;;) {
    skip(); if (p >= T.length) break;
    if (eat('function') || eat('func')) { const n = T[p++].v, ps = []; want('('); while (!is(')')) { ps.push(T[p++].v); eat(','); } p++; nls(); FN[n] = { ps, body: block() }; continue; }
    if (eat('BEGIN')) { beg.push(block()); continue; } if (eat('END')) { end.push(block()); continue; }
    let a = null, b = null; if (!is('{')) { a = expr(); if (eat(',')) b = expr(); } const body = is('{') ? block() : () => c.out(R0 + str(V.ORS)); let on = false; rules.push(b ? () => { if (!on && !tru(a())) return; on = true; if (tru(b())) on = false; body(); } : () => { if (!a || tru(a())) body(); });
  }
  let code = 0, rc = 0; const stop = f => { try { f(); return false; } catch (e) { if (e?.awk === 'exit') { code = e.n; return true; } throw e; } };
  let done = stop(() => beg.forEach(f => f()));
  if (!done && (rules.length || end.length)) rc = await inputs(c, o._, (d, f) => { V.FILENAME = f === '-' ? '' : f; V.FNR = 0; if (done) return; const L = d.split(str(V.RS) || /\n\n+/); if (L.at(-1) === '') L.pop(); for (const l of L) { V.NR++; V.FNR++; setRec(l); done = stop(() => { try { for (const r of rules) r(); } catch (e) { if (e?.awk !== 'next') throw e; } }); if (done) break; } });
  stop(() => end.forEach(f => f()));
  for (const [f, x] of Object.entries(outF)) c.fs.write(c.sh.path(f), x.s, c.user, { append: x.ap });
  return code || rc;
}
