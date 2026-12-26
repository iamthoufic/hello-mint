// A bash-style shell: lexer, parser, expansion and execution.
import { HOME, who, join, FsError } from './vfs.js';

export class Interrupt extends Error {}
export class Incomplete extends Error {}
class Syntax extends Error {}
class Flow { constructor(k, n) { this.k = k; this.n = n; } }

export class Stdin {
  constructor(s) { this.s = s; }
  all() { const s = this.s; this.s = ''; return s; }
  line() {
    if (!this.s) return null;
    const i = this.s.indexOf('\n');
    const l = i < 0 ? this.s : this.s.slice(0, i);
    this.s = i < 0 ? '' : this.s.slice(i + 1);
    return l;
  }
}
class TtyIn {
  constructor(term) { this.term = term; this.tty = true; }
  async all() { let s = '', l; while ((l = await this.line()) !== null) s += l + '\n'; return s; }
  line(o) { return this.term?.readLine ? this.term.readLine(o) : null; }
}

/* ---------- lexer ---------- */
function skipQuoted(s, i) { // i points at an opening quote, $( or `; returns index after its end
  const c = s[i];
  if (c === "'") { const e = s.indexOf("'", i + 1); if (e < 0) throw new Incomplete(); return e + 1; }
  if (c === '`') { let j = i + 1; while (j < s.length && s[j] !== '`') j += s[j] === '\\' ? 2 : 1; if (j >= s.length) throw new Incomplete(); return j + 1; }
  if (c === '"') {
    let j = i + 1;
    while (j < s.length) {
      if (s[j] === '\\') j += 2;
      else if (s[j] === '"') return j + 1;
      else if (s[j] === '$' && '({'.includes(s[j + 1] || ' ')) j = skipQuoted(s, j);
      else if (s[j] === '`') j = skipQuoted(s, j);
      else j++;
    }
    throw new Incomplete();
  }
  if (c === '$') {
    const open = s[i + 1], close = open === '(' ? ')' : '}';
    let depth = 0, j = i + 1;
    while (j < s.length) {
      if (s[j] === '\\') { j += 2; continue; }
      if (s[j] === "'" || s[j] === '"' || s[j] === '`') { j = skipQuoted(s, j); continue; }
      if (s[j] === open) depth++;
      if (s[j] === close && --depth === 0) return j + 1;
      j++;
    }
    throw new Incomplete();
  }
}
export function lex(s) {
  const out = [], here = [];
  let i = 0;
  const OPS = ['&>>', '<<<', '<<-', '&&', '||', ';;', '>>', '<<', '>&', '<&', '&>', '|&', '>', '<', '|', ';', '&', '(', ')'];
  while (i < s.length) {
    const c = s[i];
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    if (c === '\\' && s[i + 1] === '\n') { i += 2; continue; }
    if (c === '#') { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (c === '\n') {
      out.push({ t: 'op', v: '\n' }); i++;
      for (const h of here.splice(0)) {
        let body = '', done = false;
        while (i < s.length) {
          let e = s.indexOf('\n', i); if (e < 0) e = s.length;
          let l = s.slice(i, e); i = e + 1;
          if (h.strip) l = l.replace(/^\t+/, '');
          if (l === h.end) { done = true; break; }
          body += l + '\n';
        }
        if (!done) throw new Incomplete();
        h.tok.body = body;
      }
      continue;
    }
    const m = /^(\d)(?=[<>])/.exec(s.slice(i, i + 2));
    let fd = null;
    if (m) { fd = +m[1]; i++; }
    const op = OPS.find(o => s.startsWith(o, i));
    if (op) {
      const tok = { t: 'op', v: op, fd };
      out.push(tok); i += op.length;
      if (op === '<<' || op === '<<-') {
        const w = /^[ \t]*([^\s;|&<>]+)/.exec(s.slice(i));
        if (!w) throw new Syntax('syntax error near unexpected token `newline\'');
        i += w[0].length;
        tok.raw = /['"\\]/.test(w[1]);
        here.push({ tok, end: w[1].replace(/['"\\]/g, ''), strip: op === '<<-' });
      }
      continue;
    }
    let j = i;
    while (j < s.length && !' \t\r\n;|&<>()'.includes(s[j])) {
      if (s[j] === '\\') { if (j + 1 >= s.length) throw new Incomplete(); j += 2; }
      else if (s[j] === "'" || s[j] === '"' || s[j] === '`' || (s[j] === '$' && '({'.includes(s[j + 1] || ' '))) j = skipQuoted(s, j);
      else j++;
    }
    out.push({ t: 'w', v: s.slice(i, j) });
    i = j;
  }
  if (here.length) throw new Incomplete();
  return out;
}

/* ---------- parser ---------- */
const REDIR = new Set(['>', '>>', '<', '<<', '<<-', '<<<', '>&', '<&', '&>', '&>>']);
const CLOSERS = new Set(['then', 'else', 'elif', 'fi', 'do', 'done', 'esac', '}']);
export function parse(src) {
  const T = lex(src);
  let p = 0;
  const peek = () => T[p];
  const isOp = v => T[p]?.t === 'op' && T[p].v === v;
  const isW = v => T[p]?.t === 'w' && T[p].v === v;
  const nl = () => { while (isOp('\n')) p++; };
  const bad = () => { if (!T[p]) throw new Incomplete(); throw new Syntax(`syntax error near unexpected token \`${T[p].v === '\n' ? 'newline' : T[p].v}'`); };
  const want = v => { nl(); if (!isW(v)) bad(); p++; };
  const wantOp = v => { nl(); if (!isOp(v)) bad(); p++; };

  function list(until) {
    const items = [];
    for (;;) {
      while (isOp('\n') || (items.length && isOp(';'))) p++;
      if (!T[p]) { if (until) throw new Incomplete(); break; }
      if (until && until()) break;
      if ((T[p].t === 'w' && CLOSERS.has(T[p].v)) || isOp(')') || isOp(';;') || isOp(';')) bad();
      const item = { parts: [{ op: '', cmd: pipeline() }], bg: false };
      while (isOp('&&') || isOp('||')) { const op = T[p++].v; nl(); item.parts.push({ op, cmd: pipeline() }); }
      if (isOp('&')) { p++; item.bg = true; }
      else if (T[p] && !isOp(';') && !isOp('\n') && !isOp(')') && !isOp(';;')) bad();
      items.push(item);
    }
    return { k: 'list', items };
  }
  function pipeline() {
    let neg = false;
    if (isW('!')) { neg = true; p++; }
    const cmds = [command()];
    while (isOp('|') || isOp('|&')) { p++; nl(); cmds.push(command()); }
    return { k: 'pipe', cmds, neg };
  }
  const redirs = r => {
    while (T[p]?.t === 'op' && REDIR.has(T[p].v)) {
      const o = T[p++];
      if (o.v.startsWith('<<') && o.v !== '<<<') r.push({ op: '<<', body: o.body, raw: o.raw });
      else { if (T[p]?.t !== 'w') bad(); r.push({ op: o.v, fd: o.fd, to: T[p++].v }); }
    }
    return r;
  };
  const block = (...ends) => list(() => T[p].t === 'w' && ends.includes(T[p].v));
  function command() {
    if (!peek()) throw new Incomplete();
    let n;
    if (isOp('(')) { p++; const b = list(() => isOp(')')); p++; n = { k: 'sub', body: b }; }
    else if (isW('{')) { p++; const b = block('}'); p++; n = { k: 'group', body: b }; }
    else if (isW('if')) {
      p++; n = { k: 'if', arms: [], other: null };
      let c = block('then'); p++;
      for (;;) {
        n.arms.push([c, block('elif', 'else', 'fi')]);
        const w = T[p++].v;
        if (w === 'fi') break;
        if (w === 'else') { n.other = block('fi'); p++; break; }
        c = block('then'); p++;
      }
    } else if (isW('while') || isW('until')) {
      const until = T[p++].v === 'until', c = block('do'); p++;
      n = { k: 'while', until, cond: c, body: block('done') }; p++;
    } else if (isW('for')) {
      p++;
      if (T[p]?.t !== 'w') bad();
      const name = T[p++].v; let words = null;
      nl();
      if (isW('in')) { p++; words = []; while (T[p]?.t === 'w') words.push(T[p++].v); }
      if (isOp(';')) p++;
      want('do');
      n = { k: 'for', name, words, body: block('done') }; p++;
    } else if (isW('case')) {
      p++; if (T[p]?.t !== 'w') bad();
      n = { k: 'case', word: T[p++].v, arms: [] }; want('in'); nl();
      while (!isW('esac')) {
        if (!T[p]) throw new Incomplete();
        if (isOp('(')) p++;
        const pats = [];
        for (;;) { if (T[p]?.t !== 'w') bad(); pats.push(T[p++].v); if (isOp('|')) p++; else break; }
        wantOp(')');
        const body = list(() => isOp(';;') || isW('esac'));
        if (isOp(';;')) p++;
        n.arms.push([pats, body]); nl();
      }
      p++;
    } else {
      if (isW('function')) { p++; const name = T[p++]?.v; if (isOp('(')) { p++; wantOp(')'); } nl(); return { k: 'func', name, body: command() }; }
      if (T[p].t === 'w' && T[p + 1]?.v === '(' && T[p + 1].t === 'op' && T[p + 2]?.v === ')' && /^[\w-]+$/.test(T[p].v)) {
        const name = T[p].v; p += 3; nl(); return { k: 'func', name, body: command() };
      }
      n = { k: 'cmd', assigns: [], words: [], redirs: [] };
      if (isW('[[')) { // operators inside [[ ]] are plain words
        while (T[p] && !isW(']]')) { n.words.push(T[p].t === 'op' && T[p].v !== '\n' ? `'${T[p].v}'` : T[p].v); p++; }
        if (!T[p]) throw new Incomplete();
        n.words.push(T[p++].v); redirs(n.redirs); return n;
      }
      for (;;) {
        redirs(n.redirs);
        if (T[p]?.t !== 'w') break;
        if (!n.words.length && /^[A-Za-z_]\w*\+?=/.test(T[p].v)) n.assigns.push(T[p++].v);
        else n.words.push(T[p++].v);
      }
      if (!n.words.length && !n.assigns.length && !n.redirs.length) bad();
      return n;
    }
    n.redirs = redirs([]);
    return n;
  }
  return list(null);
}

/* ---------- patterns ---------- */
export function globRe(pat, anchor = true, dots = false) {
  let r = '';
  for (let i = 0; i < pat.length; i++) {
    const c = pat[i];
    if (c === '\\' && i + 1 < pat.length) r += pat[++i].replace(/[^\w\s]/g, '\\$&');
    else if (c === '*') r += dots ? '[^]*' : '[^/]*';
    else if (c === '?') r += '[^/]';
    else if (c === '[') {
      const e = pat.indexOf(']', i + 2);
      if (e < 0) r += '\\['; else { r += '[' + pat.slice(i + 1, e).replace(/^!/, '^').replace(/\\/g, '\\\\').replace(/\[:(\w+):\]?/g, (_, k) => ({ digit: '0-9', alpha: 'a-zA-Z', upper: 'A-Z', lower: 'a-z', alnum: 'a-zA-Z0-9', space: '\\s' }[k] || '')) + ']'; i = e; }
    } else r += c.replace(/[^\w\s]/g, '\\$&');
  }
  return new RegExp(anchor ? `^(?:${r})$` : r);
}
const esc = s => s.replace(/[\\*?[\]]/g, '\\$&');
const unesc = s => s.replace(/\\([^])/g, '$1');

function braces(w) {
  for (let i = 0; i < w.length; i++) {
    const c = w[i];
    if (c === '\\') { i++; continue; }
    if (c === "'" || c === '"' || c === '`') { i = skipQuoted(w, i) - 1; continue; }
    if (c === '$' && '({'.includes(w[i + 1] || ' ')) { i = skipQuoted(w, i) - 1; continue; }
    if (c !== '{') continue;
    let d = 0, j = i, cuts = [i];
    for (; j < w.length; j++) {
      if (w[j] === '\\') { j++; continue; }
      if (w[j] === '{') d++;
      else if (w[j] === '}') { if (--d === 0) break; }
      else if (w[j] === ',' && d === 1) cuts.push(j);
    }
    if (j >= w.length) continue;
    const pre = w.slice(0, i), post = w.slice(j + 1), inner = w.slice(i + 1, j);
    let alts = null, m;
    if (cuts.length > 1) { cuts.push(j); alts = cuts.slice(1).map((x, k) => w.slice(cuts[k] + 1, x)); }
    else if ((m = /^(-?\d+)\.\.(-?\d+)(?:\.\.(-?\d+))?$/.exec(inner))) {
      alts = []; const a = +m[1], b = +m[2], st = Math.abs(+m[3] || 1), pad = /^-?0\d/.test(m[1]) ? m[1].length : 0;
      for (let x = a; a <= b ? x <= b : x >= b; x += a <= b ? st : -st) { alts.push(String(x).padStart(pad, '0')); if (alts.length > 20000) break; }
    } else if ((m = /^([a-zA-Z])\.\.([a-zA-Z])$/.exec(inner))) {
      alts = []; const a = m[1].charCodeAt(), b = m[2].charCodeAt();
      for (let x = a; a <= b ? x <= b : x >= b; x += a <= b ? 1 : -1) alts.push(String.fromCharCode(x));
    }
    if (alts) return alts.flatMap(a => braces(a).flatMap(q => braces(post).map(z => pre + q + z)));
  }
  return [w];
}

/* ---------- arithmetic ---------- */
export function arith(src, sh) {
  const T = src.match(/\s+|0x[\da-f]+|\d+|[A-Za-z_]\w*|\*\*|<<|>>|[-+*/%<>=!]=|&&|\|\||\+\+|--|[-+*/%<>=!~&|^?:(),]/gi)?.filter(x => x.trim()) || [];
  let p = 0;
  const get = n => { const v = sh.getVar(n); return v == null || v === '' ? 0 : /^-?\d+$/.test(v) ? +v : arith(String(v), sh); };
  const set = (n, v) => { sh.setVar(n, String(v)); return v; };
  const L = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
  const div = b => { if (!b) throw new Syntax('division by 0'); return b; };
  const F = { '||': (a, b) => +!!(a || b), '&&': (a, b) => +!!(a && b), '|': (a, b) => a | b, '^': (a, b) => a ^ b, '&': (a, b) => a & b, '==': (a, b) => +(a === b), '!=': (a, b) => +(a !== b), '<': (a, b) => +(a < b), '>': (a, b) => +(a > b), '<=': (a, b) => +(a <= b), '>=': (a, b) => +(a >= b), '<<': (a, b) => a << b, '>>': (a, b) => a >> b, '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => Math.trunc(a / div(b)), '%': (a, b) => a % div(b) };
  function assign() {
    if (/^[A-Za-z_]/.test(T[p] || '') && /^(=|[-+*/%]=)$/.test(T[p + 1] || '')) { const n = T[p], o = T[p + 1]; p += 2; const v = assign(); return set(n, o === '=' ? v : F[o[0]](get(n), v)); }
    const c = bin(0);
    if (T[p] === '?') { p++; const a = assign(); p++; const b = assign(); return c ? a : b; }
    return c;
  }
  function bin(l) { if (l === L.length) return pow(); let a = bin(l + 1); while (L[l].includes(T[p])) { const o = T[p++]; a = F[o](a, bin(l + 1)); } return a; }
  function pow() { const a = un(); if (T[p] === '**') { p++; return a ** pow(); } return a; }
  function un() {
    const t = T[p++];
    if (t === '-') return -un(); if (t === '+') return un(); if (t === '!') return +!un(); if (t === '~') return ~un();
    if (t === '++' || t === '--') { const n = T[p++]; return set(n, get(n) + (t === '++' ? 1 : -1)); }
    if (t === '(') { const v = assign(); if (T[p++] !== ')') throw new Syntax(`${src}: syntax error in expression`); return v; }
    if (/^\d/.test(t || '')) return Number(t);
    if (/^[A-Za-z_]/.test(t || '')) { const v = get(t); if (T[p] === '++' || T[p] === '--') set(t, v + (T[p++] === '++' ? 1 : -1)); return v; }
    throw new Syntax(`${src}: syntax error: operand expected`);
  }
  if (!T.length) return 0;
  const v = assign();
  if (p < T.length) throw new Syntax(`${src}: syntax error in expression`);
  return v;
}

/* ---------- shell ---------- */
export class Shell {
  constructor(sys, term = null) {
    this.sys = sys; this.fs = sys.fs; this.term = term;
    this.cwd = HOME; this.user = who.user; this.code = 0;
    this.args = []; this.name = 'bash';
    this.vars = { HOME, USER: who.user, LOGNAME: who.user, SHELL: '/bin/bash', PWD: HOME, LANG: 'en_US.UTF-8', TERM: 'xterm-256color', DESKTOP_SESSION: 'cinnamon', XDG_CURRENT_DESKTOP: 'X-Cinnamon', XDG_SESSION_TYPE: who.session, PATH: '/usr/local/bin:/usr/bin:/usr/sbin', HOSTNAME: who.host };
    this.exported = new Set(Object.keys(this.vars));
    this.aliases = { ls: 'ls --color=auto', grep: 'grep --color=auto' };
    this.funcs = {}; this.jobs = []; this.history = []; this.depth = 0; this.ticks = 0;
    this.ctl = { aborted: false, hooks: new Set() };
  }
  fork() {
    const s = Object.create(this);
    s.vars = { ...this.vars }; s.exported = new Set(this.exported); s.aliases = { ...this.aliases }; s.funcs = { ...this.funcs }; s.args = [...this.args];
    return s;
  }
  async init() { try { await this.run(this.fs.read(HOME + '/.bashrc'), { quiet: true }); } catch { /* .bashrc removed */ } }
  interrupt() { this.ctl.aborted = true; for (const h of [...this.ctl.hooks]) h(); }
  check() { if (this.ctl.aborted) throw new Interrupt(); }
  sleep(ms) {
    this.check();
    const ctl = this.ctl;
    return new Promise((ok, no) => {
      const h = () => { clearTimeout(t); ctl.hooks.delete(h); no(new Interrupt()); };
      const t = setTimeout(() => { ctl.hooks.delete(h); ok(); }, ms);
      ctl.hooks.add(h);
    });
  }
  async tick() { this.check(); if (++this.ticks % 200 === 0) await this.sleep(0); }
  getVar(n) {
    if (n === '?') return String(this.code); if (n === '#') return String(this.args.length); if (n === '$') return '2417';
    if (n === '@' || n === '*') return this.args.join(' '); if (n === '0') return this.name; if (n === '!') return String(this.jobs.at(-1)?.pid ?? '');
    if (/^\d+$/.test(n)) return this.args[n - 1];
    if (n === 'RANDOM') return String(Math.floor(Math.random() * 32768));
    if (n === 'PWD') return this.cwd; if (n === 'SECONDS') return String(Math.floor(performance.now() / 1000));
    if (n === 'UID' || n === 'EUID') return this.user === 'root' ? '0' : '1000';
    return Object.hasOwn(this.vars, n) ? this.vars[n] : undefined;
  }
  setVar(n, v) { this.vars[n] = v; }
  path(p) { return join(this.cwd, p); }
  short(p = this.cwd) { if (this.user === 'root') return p === '/root' ? '~' : p.startsWith('/root/') ? '~' + p.slice(5) : p; return p === HOME ? '~' : p.startsWith(HOME + '/') ? '~' + p.slice(HOME.length) : p; }

  // Run source text. Returns the exit status.
  async run(src, { out, err, stdin, quiet } = {}) {
    const w = s => this.term?.write(s);
    const io = { in: stdin ?? new TtyIn(this.term), out: out || w, err: err || out || w, tty: !out };
    if (!quiet && !out) { this.ctl.aborted = false; this.ctl.hooks.clear(); }
    let ast;
    try { ast = parse(src); }
    catch (e) {
      if (e instanceof Syntax) { io.err(`bash: ${e.message}\n`); return this.code = 2; }
      if (e instanceof Incomplete && quiet) { io.err('bash: syntax error: unexpected end of file\n'); return this.code = 2; }
      throw e;
    }
    try { await this.exec(ast, io); }
    catch (e) {
      if (e instanceof Flow) { if (e.k === 'exit') { this.code = e.n; if (this.term && !out && !quiet) this.term.exit?.(); } else if (e.k === 'return') this.code = e.n; }
      else if (e instanceof Interrupt) { this.code = 130; if (out) throw e; }
      else if (e instanceof Syntax) { io.err(`bash: ${e.message}\n`); this.code = 1; }
      else throw e;
    }
    return this.code;
  }
  async capture(src, stdin = '') {
    let s = '';
    const sh = this.fork(); sh.depth = this.depth + 1;
    if (sh.depth > 60) throw new Syntax('maximum nesting level exceeded');
    await sh.run(src, { out: x => { s += x; }, err: x => this.errSink?.(x) ?? this.term?.write(x), stdin: new Stdin(stdin) });
    this.code = sh.code;
    return s;
  }

  async exec(n, io) {
    await this.tick();
    if (n.redirs?.length && n.k !== 'cmd') { const r = await this.redirect(n.redirs, io); if (!r) return this.code = 1; try { return await this.exec({ ...n, redirs: null }, r.io); } finally { r.done(); } }
    switch (n.k) {
      case 'list':
        for (const it of n.items) {
          if (it.bg) { this.background(it, io); continue; }
          for (const { op, cmd } of it.parts) { if ((op === '&&' && this.code) || (op === '||' && !this.code)) continue; await this.exec(cmd, io); }
        }
        return this.code;
      case 'pipe': {
        if (n.cmds.length === 1) await this.exec(n.cmds[0], io);
        else {
          let input = io.in;
          for (let i = 0; i < n.cmds.length; i++) {
            const last = i === n.cmds.length - 1, sh = this.fork(); let buf = '';
            const cio = last ? { ...io, in: input } : { in: input, err: io.err, tty: false, out: s => { buf += s; if (buf.length > 4e6) throw new Flow('full'); } };
            try { await sh.exec(n.cmds[i], cio); }
            catch (e) { if (!(e instanceof Flow)) throw e; if (e.k === 'exit') sh.code = e.n; }
            this.code = sh.code; input = new Stdin(buf);
          }
        }
        if (n.neg) this.code = +!this.code;
        return this.code;
      }
      case 'group': return this.exec(n.body, io);
      case 'sub': { const sh = this.fork(); try { await sh.exec(n.body, io); } catch (e) { if (!(e instanceof Flow)) throw e; sh.code = e.n ?? 0; } return this.code = sh.code; }
      case 'if':
        for (const [c, b] of n.arms) if (!await this.exec(c, io)) return this.exec(b, io);
        if (n.other) return this.exec(n.other, io);
        return this.code = 0;
      case 'while':
        for (;;) {
          const ok = !await this.exec(n.cond, io);
          if (ok === n.until) break;
          if (await this.loopBody(n.body, io)) break;
        }
        return this.code = 0;
      case 'for': {
        const items = n.words ? (await Promise.all(n.words.map(w => this.expand(w)))).flat() : this.args;
        this.code = 0;
        for (const v of items) { this.setVar(n.name, v); if (await this.loopBody(n.body, io)) break; }
        return this.code;
      }
      case 'case': {
        const w = await this.expandOne(n.word); this.code = 0;
        for (const [ps, b] of n.arms) for (const q of ps) if (globRe(await this.expandOne(q, true), true, true).test(w)) return this.exec(b, io);
        return 0;
      }
      case 'func': this.funcs[n.name] = n.body; return this.code = 0;
      case 'cmd': return this.simple(n, io);
    }
  }
  async loopBody(b, io) {
    try { await this.exec(b, io); }
    catch (e) { if (!(e instanceof Flow) || !['break', 'continue'].includes(e.k)) throw e; if (e.n > 1) throw new Flow(e.k, e.n - 1); return e.k === 'break'; }
    return false;
  }
  background(it, io) {
    const sh = this.fork(); sh.ctl = { aborted: false, hooks: new Set() };
    const job = { id: (this.jobs.at(-1)?.id || 0) + 1, pid: this.sys.nextPid(), sh, state: 'Running', cmd: it.src || describe(it) };
    this.jobs.push(job);
    if (io.tty) io.out(`[${job.id}] ${job.pid}\n`);
    job.promise = (async () => {
      try { for (const { op, cmd } of it.parts) { if ((op === '&&' && sh.code) || (op === '||' && !sh.code)) continue; await sh.exec(cmd, { ...io, in: new Stdin('') }); } job.state = 'Done'; }
      catch { job.state = 'Terminated'; }
      if (io.tty) job.notify = true;
    })();
    this.code = 0;
  }
  async redirect(list, io) {
    const r = { ...io }, flush = [];
    const open = (path, append) => {
      const p = this.path(path);
      if (/^\/dev\/(null|zero)$/.test(p)) return () => {};
      if (p === '/dev/tty') return io.out;
      this.fs.write(p, '', this.user, { append });
      let b = '';
      flush.push(() => { if (b) this.fs.write(p, b, this.user, { append: true }); });
      return s => { b += s; };
    };
    for (const d of list) {
      let to = d.to;
      try {
        if (d.op === '<<') { r.in = new Stdin(d.raw ? d.body : await this.expandOne(d.body, false, true)); continue; }
        to = await this.expandOne(d.to);
        if (d.op === '<<<') r.in = new Stdin(to + '\n');
        else if (d.op === '<') r.in = new Stdin(this.fs.read(this.path(to), this.user));
        else if (d.op === '>&' && to === '1') r.err = r.out;
        else if (d.op === '>&' && to === '2') { r.out = r.err; r.tty = false; }
        else if (d.op[0] === '&' || d.op === '>&') { r.out = r.err = open(to, d.op === '&>>'); r.tty = false; }
        else if (d.fd === 2) r.err = open(to, d.op === '>>');
        else { r.out = open(to, d.op === '>>'); r.tty = false; }
      } catch (e) {
        if (!(e instanceof FsError)) throw e;
        flush.forEach(f => f()); io.err(`bash: ${to}: ${e.message}\n`); return null;
      }
    }
    return { io: r, done: () => flush.forEach(f => f()) };
  }
  async simple(n, io) {
    let words = n.words, assigns = n.assigns, seen = new Set();
    while (words.length && Object.hasOwn(this.aliases, words[0]) && !seen.has(words[0])) {
      seen.add(words[0]);
      const a = parse(this.aliases[words[0]]), c = a.items[0]?.parts[0].cmd.cmds;
      if (a.items.length === 1 && a.items[0].parts.length === 1 && c.length === 1 && c[0].k === 'cmd') words = [...c[0].words, ...words.slice(1)];
      else return this.exec(parse(this.aliases[words[0]] + ' ' + words.slice(1).join(' ')), io);
    }
    const dbl = words[0] === '[[';
    const argv = [];
    this.errSink = io.err;
    const before = this.code;
    for (const w of words) argv.push(...(dbl ? [await this.expandOne(w)] : await this.expand(w)));
    const env = {};
    for (const a of assigns) {
      const m = /^(\w+)(\+?)=([^]*)$/.exec(a), v = await this.expandOne(m[3]);
      env[m[1]] = m[2] ? (this.getVar(m[1]) || '') + v : v;
    }
    const r = await this.redirect(n.redirs, io);
    if (!r) return this.code = 1;
    try {
      if (!argv.length) { Object.assign(this.vars, env); if (!/[$`]/.test(assigns.join(''))) this.code = 0; else if (this.code === before) this.code = 0; return this.code; }
      const saved = {};
      for (const k in env) { saved[k] = this.vars[k]; this.vars[k] = env[k]; }
      try { return await this.invoke(argv, r.io); }
      finally { for (const k in saved) if (saved[k] === undefined) delete this.vars[k]; else this.vars[k] = saved[k]; }
    } finally { r.done(); }
  }
  // Run an already-expanded argument vector.
  async invoke(argv, io) {
    await this.tick();
    const [name, ...args] = argv;
    const F = this.funcs[name];
    if (F) {
      const old = this.args; this.args = args; this.depth++;
      if (this.depth > 200) { this.depth--; this.args = old; io.err(`bash: ${name}: maximum function nesting level exceeded\n`); return this.code = 1; }
      try { await this.exec(F, io); }
      catch (e) { if (!(e instanceof Flow) || e.k !== 'return') throw e; this.code = e.n; }
      finally { this.args = old; this.depth--; }
      return this.code;
    }
    if (['exit', 'logout', 'return', 'break', 'continue'].includes(name)) {
      const d = name === 'break' || name === 'continue' ? 1 : this.code;
      throw new Flow(name === 'logout' ? 'exit' : name, args[0] != null ? +args[0] || 0 : d);
    }
    if (name.includes('/')) return this.code = await this.script(name, args, io, true);
    const cmd = this.sys.find(name);
    if (!cmd) { io.err(this.sys.notFound(name)); return this.code = 127; }
    const c = { args, name, io, in: io.in, out: io.out, err: io.err, tty: io.tty, sh: this, fs: this.fs, sys: this.sys, term: this.term, user: this.user, Flow };
    try { return this.code = (await cmd(c)) ?? 0; }
    catch (e) {
      if (e instanceof Flow || e instanceof Interrupt || e instanceof Syntax) throw e;
      io.err(`${name}: ${e.message}\n`);
      return this.code = 1;
    }
  }
  async script(file, args, io, direct = false) {
    const p = this.path(file), node = this.fs.get(p);
    const base = p.split('/').pop();
    if (/^\/(usr\/)?(local\/)?s?bin\//.test(p) && this.sys.find(base)) return this.invoke([base, ...args], io);
    if (!node) { io.err(`bash: ${file}: No such file or directory\n`); return 127; }
    if (node.t === 'd') { io.err(`bash: ${file}: Is a directory\n`); return 126; }
    if (direct && !this.fs.can(node, this.user === 'root' ? 'x' : this.user, 1)) { io.err(`bash: ${file}: Permission denied\n`); return 126; }
    const src = this.fs.read(p, this.user);
    const sh = this.fork(); sh.args = args; sh.name = file; sh.depth = this.depth + 1;
    if (sh.depth > 60) { io.err('bash: too many nested scripts\n'); return 1; }
    try { await sh.exec(parse(src), io); }
    catch (e) {
      if (e instanceof Flow) sh.code = e.n ?? 0;
      else if (e instanceof Syntax) { io.err(`${file}: ${e.message}\n`); return 2; }
      else if (e instanceof Incomplete) { io.err(`${file}: syntax error: unexpected end of file\n`); return 2; }
      else throw e;
    }
    return sh.code;
  }

  /* ----- expansion ----- */
  async expand(raw) {
    const out = [];
    for (const w of braces(raw)) {
      for (const f of await this.fields(w, true)) {
        if (/(^|[^\\])(\\\\)*[*?[]/.test(f)) { const g = this.glob(f); if (g.length) { out.push(...g); continue; } }
        out.push(unesc(f));
      }
    }
    return out;
  }
  async expandOne(raw, keepPattern = false, heredoc = false) {
    const f = (await this.fields(raw, false, heredoc)).join(' ');
    return keepPattern ? f : unesc(f);
  }
  async fields(raw, split, heredoc = false) {
    const out = []; let cur = '', has = false;
    const push = () => { if (has || cur) out.push(cur); cur = ''; has = false; };
    const add = (v, q) => {
      if (q || !split) { cur += q || heredoc ? esc(v) : v.replace(/\\/g, '\\\\'); if (q) has = true; return; }
      const parts = v.split(/[ \t\n]+/);
      parts.forEach((x, i) => { if (i) push(); cur += x.replace(/\\/g, '\\\\'); });
    };
    let i = 0;
    if (!heredoc && raw[0] === '~') { const m = /^~([a-z_][\w-]*)?(?=\/|$)/.exec(raw); if (m && (!m[1] || m[1] === 'root' || m[1] === who.user)) { cur = m[1] === 'root' || (!m[1] && this.user === 'root') ? '/root' : m[1] ? HOME : this.getVar('HOME') ?? HOME; i = m[0].length; } }
    const dollar = async q => { // at raw[i] === '$'
      const nx = raw[i + 1];
      if (nx === '(') {
        const e = skipQuoted(raw, i);
        if (raw[i + 2] === '(' && raw[e - 2] === ')') { const x = await this.expandOne(raw.slice(i + 3, e - 2), false, true); i = e; add(String(arith(x, this)), q); return; }
        const s = (await this.capture(raw.slice(i + 2, e - 1))).replace(/\n+$/, ''); i = e; add(s, q); return;
      }
      if (nx === '{') { const e = skipQuoted(raw, i), x = raw.slice(i + 2, e - 1); i = e; add(await this.param(x), q); return; }
      const m = /^\$([A-Za-z_]\w*|[?#$!@*0-9])/.exec(raw.slice(i));
      if (!m) { cur += '$'; i++; return; }
      i += m[0].length;
      if (m[1] === '@' && q) { this.args.forEach((a, k) => { if (k) { has = true; push(); } add(a, true); }); return; }
      add(this.getVar(m[1]) ?? '', q);
    };
    const tick = async q => { const e = skipQuoted(raw, i), s = (await this.capture(raw.slice(i + 1, e - 1).replace(/\\([`\\$])/g, '$1'))).replace(/\n+$/, ''); i = e; add(s, q); };
    while (i < raw.length) {
      const c = raw[i];
      if (c === '$' && raw[i + 1] === "'" && !heredoc) { const e = skipQuoted(raw, i + 1); add(cEscapes(raw.slice(i + 2, e - 1)), true); i = e; }
      else if (c === '$') await dollar(heredoc);
      else if (c === '`') await tick(heredoc);
      else if (heredoc) { if (c === '\\' && '$`\\'.includes(raw[i + 1] || ' ')) { cur += esc(raw[i + 1]); i += 2; } else { cur += esc(c); i++; } }
      else if (c === "'") { const e = skipQuoted(raw, i); add(raw.slice(i + 1, e - 1), true); i = e; }
      else if (c === '"') {
        has = !(raw.slice(i, i + 4) === '"$@"' && !this.args.length); i++;
        while (raw[i] !== '"') {
          if (raw[i] === '\\') { if ('$`"\\'.includes(raw[i + 1])) cur += esc(raw[i + 1]); else if (raw[i + 1] !== '\n') cur += '\\\\' + esc(raw[i + 1]); i += 2; }
          else if (raw[i] === '$') await dollar(true);
          else if (raw[i] === '`') await tick(true);
          else cur += esc(raw[i++]);
        }
        i++;
      }
      else if (c === '\\') { if (raw[i + 1] !== '\n') { cur += '\\' + (raw[i + 1] ?? ''); has = true; } i += 2; }
      else { cur += c; i++; }
    }
    push();
    return out;
  }
  async param(x) {
    let m;
    if ((m = /^#(\w+|@|\*)$/.exec(x))) return String('@*'.includes(m[1]) ? this.args.length : (this.getVar(m[1]) ?? '').length);
    m = /^([A-Za-z_]\w*|[?#$!@*]|\d+)([^]*)$/.exec(x);
    if (!m) throw new Syntax(`\${${x}}: bad substitution`);
    const v = this.getVar(m[1]), r = m[2];
    if (!r) return v ?? '';
    let k;
    if ((k = /^(:?)([-=+?])([^]*)$/.exec(r))) {
      const empty = v == null || (k[1] && v === '');
      if (k[2] === '+') return empty ? '' : this.expandOne(k[3]);
      if (!empty) return v;
      const d = await this.expandOne(k[3]);
      if (k[2] === '=') this.setVar(m[1], d);
      if (k[2] === '?') throw new Syntax(`${m[1]}: ${d || 'parameter null or not set'}`);
      return d;
    }
    const s = v ?? '';
    if ((k = /^:([^:]+)(?::([^]+))?$/.exec(r))) { const o = arith(await this.expandOne(k[1]), this), a = o < 0 ? s.length + o : o; if (k[2] == null) return s.slice(a); const l = arith(await this.expandOne(k[2]), this); return l < 0 ? s.slice(a, l) : s.substr(a, l); }
    if ((k = /^(##?|%%?)([^]*)$/.exec(r))) {
      const re = globRe(await this.expandOne(k[2], true), true, true), n = s.length, long = k[1].length === 2, front = k[1][0] === '#';
      for (let q = 0; q <= n; q++) { const l = long ? n - q : q; if (re.test(front ? s.slice(0, l) : s.slice(n - l))) return front ? s.slice(l) : s.slice(0, n - l); }
      return s;
    }
    if ((k = /^\/(\/?)((?:\\.|[^/])+)(?:\/([^]*))?$/.exec(r))) { const re = globRe(await this.expandOne(k[2], true), false, true), to = await this.expandOne(k[3] || ''); return s.replace(new RegExp(re.source, k[1] ? 'g' : ''), () => to); }
    if (r === '^^') return s.toUpperCase(); if (r === ',,') return s.toLowerCase();
    if (r === '^') return s.charAt(0).toUpperCase() + s.slice(1); if (r === ',') return s.charAt(0).toLowerCase() + s.slice(1);
    throw new Syntax(`\${${x}}: bad substitution`);
  }
  glob(pat) {
    const abs = pat[0] === '/', parts = pat.split('/').filter(Boolean), trail = pat.endsWith('/') ? '/' : '';
    let bases = [abs ? '/' : ''];
    parts.forEach((q, k) => {
      const magic = /(^|[^\\])[*?[]/.test(q), re = magic && globRe(q), next = [];
      for (const b of bases) {
        const at = this.path(b || '.');
        if (!magic) { const n = unesc(q); if (this.fs.exists(join(at, n))) next.push(b + n); continue; }
        let names = []; try { names = this.fs.list(at, this.user); } catch { /* unreadable */ }
        for (const n of names) if (re.test(n) && (n[0] !== '.' || q[0] === '.')) next.push(b + n);
      }
      bases = k < parts.length - 1 ? next.filter(x => this.fs.isDir(this.path(x))).map(x => x + '/') : next;
    });
    return bases.map(b => b + trail);
  }

  /* ----- tab completion ----- */
  complete(line) {
    const m = /(?:[^\s\\]|\\.)*$/.exec(line), word = m[0].replace(/\\(.)/g, '$1'), head = line.slice(0, m.index);
    const first = /(^|[|;&(]\s*|\bsudo\s+)$/.test(head) && !word.includes('/');
    let found;
    if (first) found = [...new Set([...this.sys.names(), ...Object.keys(this.aliases), ...Object.keys(this.funcs), 'exit'])].filter(n => n.startsWith(word)).map(n => ({ full: n, label: n, dir: false }));
    else {
      const cut = word.lastIndexOf('/') + 1, d = word.slice(0, cut), f = word.slice(cut), at = this.path(d.replace(/^~(?=\/)/, HOME) || '.');
      let names = []; try { names = this.fs.list(at, this.user); } catch { /* nothing to offer */ }
      found = names.filter(n => n.startsWith(f) && (f || n[0] !== '.')).map(n => { const dir = this.fs.isDir(join(at, n)); return { full: d + n, label: n + (dir ? '/' : ''), dir }; });
      if (/^cd\s+$/.test(head)) found = found.filter(x => x.dir);
      if (/\bapt(-get)?\s+(install|show|remove)\s+(\S+\s+)*$/.test(head)) found = Object.keys(this.sys.catalog).filter(n => n.startsWith(word)).map(n => ({ full: n, label: n }));
    }
    const q = s => s.replace(/[ '"()&;|<>$`\\*?]/g, '\\$&');
    if (!found.length) return { line, options: [] };
    if (found.length === 1) return { line: head + q(found[0].full) + (found[0].dir ? '/' : ' '), options: [] };
    let pre = found[0].full;
    for (const x of found) while (!x.full.startsWith(pre)) pre = pre.slice(0, -1);
    return { line: head + (pre.length > word.length ? q(pre) : m[0]), options: pre.length > word.length ? [] : found.map(x => x.label) };
  }
}
function describe(it) { const c = it.parts[0].cmd.cmds[0]; return c.words ? c.words.join(' ') : c.k; }
export function cEscapes(s) {
  return s.replace(/\\(0[0-7]{0,3}|x[\da-fA-F]{1,2}|u[\da-fA-F]{1,4}|[0-7]{1,3}|[^])/g, (m, c) => {
    const T = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"' };
    if (T[c]) return T[c];
    if (/^[xu]/.test(c)) return String.fromCharCode(parseInt(c.slice(1), 16));
    if (/^[0-7]/.test(c)) return String.fromCharCode(parseInt(c, 8));
    return m;
  });
}
