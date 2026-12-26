// Every command available in the terminal. Each gets a context c and returns an exit status.
import { HOME, who, zoned, rootPart, join, normalize, basename, dirname, boot, memInfo } from './vfs.js';
import { arith, cEscapes, globRe, Interrupt } from './shell.js';
import { sed, awk, toRe } from './textlang.js';
import { extra } from './commands-system.js';

/* ----- helpers ----- */
export const col = (code, s) => `\x1b[${code}m${s}\x1b[0m`;
// opts(['-n','5','f'], 'n:') -> {n:'5', _:['f']}. Letters followed by ':' take a value. Long options map through `long`.
export function opts(args, spec = '', long = {}) {
  const o = { _: [] }; let end = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (end || a === '-' || a[0] !== '-') { o._.push(a); continue; }
    if (a === '--') { end = true; continue; }
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split(/=([^]*)/); const m = long[k];
      if (m) { if (spec.includes(m + ':')) o[m] = v ?? args[++i]; else o[m] = true; } else o[k] = v ?? true;
      continue;
    }
    for (let j = 1; j < a.length; j++) {
      if (spec.includes(a[j] + ':')) { o[a[j]] = a.slice(j + 1) || args[++i]; break; }
      o[a[j]] = true;
    }
  }
  return o;
}
export const lines = s => { const l = s.split('\n'); if (l.at(-1) === '') l.pop(); return l; };
export const human = b => { if (b < 1024) return String(b); const u = 'KMGT'; let i = -1; do { b /= 1024; i++; } while (b >= 1024 && i < 3); return (b < 10 ? Math.ceil(b * 10) / 10 : Math.ceil(b)) + u[i]; };
export const modeStr = n => ({ d: 'd', l: 'l' }[n.t] || (n.dev ? 'c' : '-')) + [6, 3, 0].map(s => (n.m >> s & 4 ? 'r' : '-') + (n.m >> s & 2 ? 'w' : '-') + (n.m >> s & 1 ? 'x' : '-')).join('').replace(/.$/, x => n.m & 0o1000 ? 't' : x);
const err = (c, m, code = 1) => { c.err(`${c.name}: ${m}\n`); return code; };
// Read each file operand (or stdin) and pass its text to fn.
async function inputs(c, files, fn) {
  let rc = 0;
  for (const f of files.length ? files : ['-']) {
    if (f === '-') { await fn(await c.in.all(), '-'); continue; }
    let d; try { d = c.fs.read(c.sh.path(f), c.user); } catch (e) { rc = err(c, `${f}: ${e.message}`); continue; }
    await fn(d, f);
  }
  return rc;
}
const each = (c, files, verb, fn) => { let rc = 0; for (const f of files) try { fn(f, c.sh.path(f)); } catch (e) { rc = err(c, `${verb} '${f}': ${e.message}`); } return rc; };
const need = c => err(c, `missing operand\nTry 'man ${c.name}' for help.`);
export function columns(items, width = 80, len = items.map(s => s.length)) {
  if (!items.length) return '';
  const w = Math.max(...len) + 2, n = Math.max(1, Math.floor(width / w)), rows = Math.ceil(items.length / n); let s = '';
  for (let r = 0; r < rows; r++) { let l = ''; for (let k = r; k < items.length; k += rows) l += items[k] + (k + rows < items.length ? ' '.repeat(w - len[k]) : ''); s += l + '\n'; }
  return s;
}
const dateFmt = (d, f) => {
  const p = (n, w = 2) => String(n).padStart(w, '0'), D = d.toLocaleDateString('en-US', { weekday: 'long' }), B = d.toLocaleDateString('en-US', { month: 'long' }), h = d.getHours() % 12 || 12, z = -d.getTimezoneOffset();
  const M = { Y: d.getFullYear(), y: p(d.getFullYear() % 100), m: p(d.getMonth() + 1), d: p(d.getDate()), e: String(d.getDate()).padStart(2), H: p(d.getHours()), I: p(h), M: p(d.getMinutes()), S: p(d.getSeconds()), A: D, a: D.slice(0, 3), B, b: B.slice(0, 3), h: B.slice(0, 3), p: d.getHours() < 12 ? 'AM' : 'PM', s: Math.floor(d / 1000), N: p(d.getMilliseconds(), 3) + '000000', n: '\n', t: '\t', u: d.getDay() || 7, w: d.getDay(), j: p(Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 864e5), 3), z: (z < 0 ? '-' : '+') + p(Math.floor(Math.abs(z) / 60)) + p(Math.abs(z) % 60), Z: (/\(([^)]+)\)/.exec(d.toString())?.[1].match(/\b[A-Z]/g) || ['UTC']).join(''), '%': '%' };
  M.F = `${M.Y}-${M.m}-${M.d}`; M.T = `${M.H}:${M.M}:${M.S}`; M.D = `${M.m}/${M.d}/${M.y}`; M.R = `${M.H}:${M.M}`; M.c = `${M.a} ${M.b} ${M.e} ${M.T} ${M.Y}`; M.x = M.D; M.X = M.T;
  return f.replace(/%-?([a-zA-Z%])/g, (m, k) => { const v = M[k]; return v == null ? m : m[1] === '-' ? String(v).replace(/^[0 ]+(?=\d)/, '') : v; });
};
const lsDate = t => dateFmt(new Date(t), Date.now() - t > 15552e6 ? '%b %e  %Y' : '%b %e %H:%M');
function printf(f, a) {
  let i = 0, s = '', used;
  do {
    used = false;
    s += cEscapes(f).replace(/%(-|0|\+)?(\d+|\*)?(?:\.(\d+))?([sdifgxXocbqu%])/g, (_, fl, w, pr, t) => {
      if (t === '%') return '%';
      if (w === '*') w = a[i++];
      let v = a[i++] ?? (/[sbcq]/.test(t) ? '' : '0'); used = true;
      if (/[diu]/.test(t)) { v = String(Math.trunc(Number(v) || 0)); if (fl === '+' && v >= 0) v = '+' + v; }
      else if (t === 'f') v = (Number(v) || 0).toFixed(pr ?? 6); else if (t === 'g') v = String(Number(v) || 0);
      else if (/x/i.test(t)) { v = (Number(v) || 0).toString(16); if (t === 'X') v = v.toUpperCase(); } else if (t === 'o') v = (Number(v) || 0).toString(8);
      else if (t === 'c') v = v[0] || ''; else if (t === 'b') v = cEscapes(v); else if (pr != null) v = v.slice(0, +pr);
      return w ? (fl === '-' ? v.padEnd(+w) : v.padStart(+w, fl === '0' ? '0' : ' ')) : v;
    });
  } while (used && i < a.length);
  return s;
}
export { printf };

function testExpr(c, a) {
  const fs = c.fs, P = p => c.sh.path(p), get = p => p ? fs.get(P(p)) : null;
  const U = { '-e': get, '-f': p => get(p)?.t === 'f', '-d': p => get(p)?.t === 'd', '-r': p => { const n = get(p); return n && fs.can(n, c.user, 4); }, '-w': p => { const n = get(p); return n && fs.can(n, c.user, 2); }, '-x': p => { const n = get(p); return n && fs.can(n, c.user, 1); }, '-s': p => { const n = get(p); return n && fs.size(n) > 0; }, '-L': p => fs.get(P(p), { follow: false })?.t === 'l', '-h': p => U['-L'](p), '-z': s => s === '', '-n': s => s !== '', '-v': s => c.sh.getVar(s) != null };
  const dbl = c.name === '[[', num = s => { if (!/^\s*[-+]?\d+\s*$/.test(s)) { if (dbl) return arith(s, c.sh); throw new Error(`${s}: integer expression expected`); } return +s; };
  const B = { '=': (x, y) => dbl ? globRe(y, true, true).test(x) : x === y, '!=': (x, y) => !B['='](x, y), '<': (x, y) => x < y, '>': (x, y) => x > y, '=~': (x, y) => { const m = new RegExp(y).exec(x); if (m) c.sh.setVar('BASH_REMATCH', m[0]); return m; }, '-eq': (x, y) => num(x) === num(y), '-ne': (x, y) => num(x) !== num(y), '-lt': (x, y) => num(x) < num(y), '-le': (x, y) => num(x) <= num(y), '-gt': (x, y) => num(x) > num(y), '-ge': (x, y) => num(x) >= num(y), '-nt': (x, y) => (get(x)?.mt || 0) > (get(y)?.mt || 0), '-ot': (x, y) => (get(x)?.mt || 0) < (get(y)?.mt || 0) };
  B['=='] = B['='];
  let p = 0;
  const or = () => { let v = and(); while (a[p] === '-o' || a[p] === '||') { p++; const r = and(); v = v || r; } return v; };
  const and = () => { let v = un(); while (a[p] === '-a' || a[p] === '&&') { p++; const r = un(); v = v && r; } return v; };
  const un = () => {
    if (a[p] === '!' && p + 1 < a.length) { p++; return !un(); }
    if (a[p] === '(') { p++; const v = or(); p++; return v; }
    if (Object.hasOwn(B, a[p + 1] ?? '') && p + 2 < a.length) { const v = B[a[p + 1]](a[p], a[p + 2]); p += 3; return v; }
    if (Object.hasOwn(U, a[p] ?? '') && p + 1 < a.length) { const v = U[a[p]](a[p + 1]); p += 2; return v; }
    return !!a[p++];
  };
  if (!a.length) return false;
  const v = or();
  if (p < a.length) throw new Error('too many arguments');
  return v;
}

function parseMode(spec, m, isDir) {
  if (/^[0-7]{3,4}$/.test(spec)) return parseInt(spec, 8);
  for (const part of spec.split(',')) {
    const x = /^([ugoa]*)([-+=])([rwxXt]*)$/.exec(part); if (!x) throw new Error(`invalid mode: '${spec}'`);
    let b = 0; for (const k of x[3]) b |= { r: 4, w: 2, x: 1, X: isDir || m & 0o111 ? 1 : 0, t: 0 }[k];
    const who = !x[1] || x[1].includes('a') ? 'ugo' : x[1];
    for (const w of who) { const s = { u: 6, g: 3, o: 0 }[w]; if (x[2] === '+') m |= b << s; else if (x[2] === '-') m &= ~(b << s); else m = (m & ~(7 << s)) | b << s; }
    if (x[3].includes('t')) m = x[2] === '-' ? m & ~0o1000 : m | 0o1000;
  }
  return m;
}
const walk = (fs, p, user, fn, depth = 0) => { const n = fs.get(p, { follow: false }); if (!n) return; if (fn(p, n, depth) === false) return; if (n.t === 'd') { let l = []; try { l = fs.list(p, user); } catch { fn(p, null, depth); } for (const x of l) walk(fs, join(p, x), user, fn, depth + 1); } };

async function hash(c, algo) {
  const o = opts(c.args);
  return inputs(c, o._, async (d, f) => { const b = new TextEncoder().encode(d); c.out(`${algo === 'MD5' ? md5(b) : [...new Uint8Array(await crypto.subtle.digest(algo, b))].map(x => x.toString(16).padStart(2, '0')).join('')}  ${f}\n`); });
}
function md5(b) {
  const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0), S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const n = b.length, len = ((n + 8 >> 6) + 1) * 64, m = new Uint8Array(len); m.set(b); m[n] = 128; const v = new DataView(m.buffer); v.setUint32(len - 8, n * 8, true);
  let h = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476];
  for (let o = 0; o < len; o += 64) {
    let [a, x, y, z] = h;
    for (let i = 0; i < 64; i++) { const r = i >> 4; let f = [x & y | ~x & z, z & x | ~z & y, x ^ y ^ z, y ^ (x | ~z)][r], g = [i, 5 * i + 1, 3 * i + 5, 7 * i][r] % 16; f = f + a + K[i] + v.getInt32(o + g * 4, true) | 0; a = z; z = y; y = x; const s = S[r * 4 + i % 4]; x = x + (f << s | f >>> 32 - s) | 0; }
    h = [h[0] + a | 0, h[1] + x | 0, h[2] + y | 0, h[3] + z | 0];
  }
  const r = new DataView(new ArrayBuffer(16)); h.forEach((x, i) => r.setInt32(i * 4, x, true)); return [...new Uint8Array(r.buffer)].map(x => x.toString(16).padStart(2, '0')).join('');
}
const b64 = { enc: s => btoa(String.fromCharCode(...new TextEncoder().encode(s))), dec: s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), x => x.charCodeAt())) };
function lcs(a, b) { // line diff -> [[' '|'-'|'+', line, i, j]]
  if (a.length * b.length > 4e6) return [...a.map((l, i) => ['-', l, i, 0]), ...b.map((l, j) => ['+', l, a.length, j])];
  const t = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const r = []; let i = 0, j = 0;
  while (i < a.length || j < b.length) if (i < a.length && j < b.length && a[i] === b[j]) r.push([' ', a[i], i++, j++]); else if (i < a.length && (j >= b.length || t[i + 1][j] >= t[i][j + 1])) r.push(['-', a[i], i++, j]); else r.push(['+', b[j], i, j++]);
  return r;
}
export function unified(a, b, na, nb, color) {
  const d = lcs(lines(a), lines(b)); if (d.every(x => x[0] === ' ')) return '';
  const p = (k, s) => color ? col(k, s) : s; let s = p(1, `--- ${na}`) + '\n' + p(1, `+++ ${nb}`) + '\n';
  const keep = d.map((_, i) => d.slice(Math.max(0, i - 3), i + 4).some(x => x[0] !== ' '));
  for (let i = 0; i < d.length; i++) {
    if (!keep[i]) continue; let e = i; while (e < d.length && keep[e]) e++;
    const h = d.slice(i, e), o = h.filter(x => x[0] !== '+').length, n = h.filter(x => x[0] !== '-').length;
    s += p(36, `@@ -${o ? h[0][2] + 1 : 0},${o} +${n ? h[0][3] + 1 : 0},${n} @@`) + '\n' + h.map(([k, l]) => k === '-' ? p(31, k + l) : k === '+' ? p(32, k + l) : k + l).join('\n') + '\n'; i = e;
  }
  return s;
}
const nArg = (c, o, k = 'n') => { const a = c.args.find(x => /^-\d+$/.test(x)); return o[k] ?? (a ? a.slice(1) : '10'); };

/* ----- commands ----- */
export const commands = {
  async ls(c) {
    const o = opts(c.args, 'I:', { all: 'a', 'almost-all': 'A', recursive: 'R', 'human-readable': 'h', reverse: 'r' }), { fs, sh } = c, long = o.l || o.o || o.g || c.name === 'vdir';
    const color = o.color === 'always' || (c.tty && o.color !== 'never' && c.name === 'ls');
    const paint = (n, node, full) => { const t = node.t === 'l' ? fs.get(full) : node; const s = color ? node.t === 'l' ? col(t ? '1;36' : '31', n) : node.t === 'd' ? node.m & 0o1000 ? col('30;42', n) : col('1;34', n) : node.m & 0o111 ? col('1;32', n) : /\.(png|jpe?g|gif|svg)$/i.test(n) ? col('1;35', n) : /\.(zip|t?gz|tar)$/i.test(n) ? col('1;31', n) : n : n; const f = o.F || (o.p && node.t === 'd') ? node.t === 'd' ? '/' : node.t === 'l' ? long ? '' : '@' : o.F && node.m & 0o111 ? '*' : '' : ''; return [s + f, n.length + f.length]; };
    const show = (ents, total) => {
      if (o.S) ents.sort((a, b) => fs.size(b[1]) - fs.size(a[1])); else if (o.t) ents.sort((a, b) => b[1].mt - a[1].mt); if (o.r) ents.reverse();
      if (long) {
        const sz = ents.map(([, n]) => o.h ? human(fs.size(n)) : String(fs.size(n))), w = Math.max(0, ...sz.map(x => x.length));
        if (total) c.out(`total ${o.h ? human(ents.reduce((s, [, n]) => s + Math.ceil(fs.size(n) / 4096) * 4096, 0)) : ents.reduce((s, [, n]) => s + Math.ceil(fs.size(n) / 4096) * 4, 0)}\n`);
        ents.forEach(([n, node, full], i) => c.out(`${o.i ? '131' + n.length + i + ' ' : ''}${modeStr(node)} ${String(node.t === 'd' ? 2 + Object.values(node.c).filter(x => x.t === 'd').length : 1).padStart(2)} ${node.o.padEnd(4)} ${node.o.padEnd(4)} ${sz[i].padStart(w)} ${lsDate(node.mt)} ${paint(n, node, full)[0]}${node.t === 'l' ? ' -> ' + node.to : ''}\n`));
      } else { const p = ents.map(e => paint(...e)); if (o['1'] || !c.tty) p.forEach(x => c.out(x[0] + '\n')); else c.out(columns(p.map(x => x[0]), c.term?.cols || 80, p.map(x => x[1]))); }
    };
    let rc = 0; const files = [], dirs = [];
    for (const a of o._.length ? o._ : ['.']) {
      const p = sh.path(a);
      try { const n = fs.resolve(p, { user: c.user, follow: !long }).node; if (n.t === 'd' && !o.d) dirs.push([a, p]); else files.push([a, n, p]); }
      catch (e) { c.err(`ls: cannot access '${a}': ${e.message}\n`); rc = 2; }
    }
    if (files.length) show(files);
    const one = async (label, p, head) => {
      let names; try { names = fs.list(p, c.user); } catch (e) { c.err(`ls: cannot open directory '${label}': ${e.message}\n`); rc = 2; return; }
      if (!o.a && !o.A) names = names.filter(n => n[0] !== '.');
      const ents = names.map(n => [n, fs.get(join(p, n), { follow: false }), join(p, n)]);
      const all = o.a ? [['.', fs.get(p), p], ['..', fs.get(dirname(p)), dirname(p)], ...ents] : ents;
      if (head) c.out(`${head.nl ? '\n' : ''}${label}:\n`); show(all, true); await sh.tick();
      if (o.R) for (const [n, node, f] of ents) if (node.t === 'd') await one(`${label.replace(/\/$/, '')}/${n}`, f, { nl: true });
    };
    for (let i = 0; i < dirs.length; i++) await one(...dirs[i], (dirs.length > 1 || files.length || o.R) && { nl: i > 0 || files.length > 0 });
    return rc;
  },
  cd(c) {
    let t = c.args.filter(a => a !== '--')[0]; if (c.args.length > 1) return err(c, 'too many arguments');
    if (t == null) t = c.user === 'root' ? '/root' : HOME; const back = t === '-'; if (back) { t = c.sh.getVar('OLDPWD'); if (!t) return err(c, 'OLDPWD not set'); }
    const p = c.sh.path(t);
    try { const { node } = c.fs.resolve(p, { user: c.user }); if (node.t !== "d") throw new Error("Not a directory"); if (!c.fs.can(node, c.user, 1)) throw new Error('Permission denied'); c.sh.setVar('OLDPWD', c.sh.cwd); c.sh.cwd = p; }
    catch (e) { c.err(`bash: cd: ${t}: ${e.message}\n`); return 1; }
    if (back) c.out(c.sh.cwd + '\n');
  },
  pwd(c) { c.out(c.sh.cwd + '\n'); },
  mkdir(c) { const o = opts(c.args, 'm:', { parents: 'p', verbose: 'v' }); if (!o._.length) return need(c); return each(c, o._, 'cannot create directory', (f, p) => { c.fs.mkdir(p, c.user, o.p); if (o.m) c.fs.get(p).m = parseMode(o.m, 0o755, true); if (o.v) c.out(`mkdir: created directory '${f}'\n`); }); },
  rmdir(c) { const o = opts(c.args); if (!o._.length) return need(c); return each(c, o._, 'failed to remove', (f, p) => { const n = c.fs.resolve(p, { user: c.user, follow: false }).node; if (n.t !== 'd') throw new Error('Not a directory'); if (Object.keys(n.c).length) throw new Error('Directory not empty'); c.fs.remove(p, c.user); }); },
  async rm(c) {
    const o = opts(c.args, '', { recursive: 'r', force: 'f', verbose: 'v', interactive: 'i' }); if (!o._.length) return o.f ? 0 : need(c); let rc = 0;
    for (const f of o._) {
      const p = c.sh.path(f);
      if (p === '/') { c.err("rm: it is dangerous to operate recursively on '/'\nrm: use --no-preserve-root to override this failsafe\n\x1b[2mGood instinct to test it here and not on a real machine. This desktop will not do it either way.\x1b[0m\n"); rc = 1; continue; }
      const n = c.fs.get(p, { follow: false, user: c.user });
      if (!n) { if (!o.f) rc = err(c, `cannot remove '${f}': No such file or directory`); continue; }
      if (n.t === 'd' && !o.r && !o.R && !(o.d && !Object.keys(n.c).length)) { rc = err(c, `cannot remove '${f}': Is a directory`); continue; }
      if (o.i && !/^y/i.test(await c.in.line({ prompt: `rm: remove ${n.t === 'd' ? 'directory' : 'regular file'} '${f}'? ` }) || '')) continue;
      try { c.fs.remove(p, c.user); if (o.v) c.out(`removed '${f}'\n`); } catch (e) { rc = err(c, `cannot remove '${f}': ${e.message}`); }
    }
    return rc;
  },
  async cp(c) { return transfer(c, 'copy'); },
  async mv(c) { return transfer(c, 'move'); },
  touch(c) { const o = opts(c.args, 'dtr:'); if (!o._.length) return need(c); return each(c, o._, 'cannot touch', (f, p) => { const n = c.fs.get(p); if (n) { if (!c.fs.can(n, c.user, 2)) throw new Error('Permission denied'); n.mt = Date.now(); c.fs.changed(); } else if (!o.c) c.fs.write(p, '', c.user); }); },
  ln(c) { const o = opts(c.args, '', { symbolic: 's', force: 'f' }), [t, l] = o._; if (!t) return need(c); let p = c.sh.path(l || basename(t)); if (c.fs.isDir(p)) p = join(p, basename(t)); try { if (o.f && c.fs.get(p, { follow: false })) c.fs.remove(p, c.user); if (o.s) c.fs.symlink(t, p, c.user); else { const { node } = c.fs.resolve(c.sh.path(t), { user: c.user }); if (node.t === 'd') return err(c, `${t}: hard link not allowed for directory`); c.fs.copy(c.sh.path(t), p, c.user, true); } } catch (e) { return err(c, `failed to create link '${l || basename(t)}': ${e.message}`); } },
  readlink(c) { const o = opts(c.args), p = c.sh.path(o._[0] || ''); if (o.f) { c.out((c.fs.exists(p) ? c.fs.resolve(p).path : p) + '\n'); return; } const n = c.fs.get(p, { follow: false }); if (n?.t !== 'l') return 1; c.out(n.to + '\n'); },
  realpath(c) { return each(c, opts(c.args)._, 'cannot resolve', (f, p) => c.out(c.fs.resolve(p).path + '\n')); },
  basename(c) { if (!c.args[0]) return need(c); let b = basename(c.args[0]); if (c.args[1] && b !== c.args[1] && b.endsWith(c.args[1])) b = b.slice(0, -c.args[1].length); c.out(b + '\n'); },
  dirname(c) { if (!c.args[0]) return need(c); const a = c.args[0].replace(/\/+$/, ''), i = a.lastIndexOf('/'); c.out((i < 0 ? '.' : a.slice(0, i) || '/') + '\n'); },
  stat(c) { const o = opts(c.args, 'c:'); return each(c, o._, 'cannot statx', (f, p) => { const n = c.fs.resolve(p, { user: c.user, follow: false }).node, oct = (n.m & 0o7777).toString(8), u = n.o === 'root' ? 0 : 1000; if (o.c) { c.out(o.c.replace(/%([sanUFy])/g, (_, k) => ({ s: c.fs.size(n), a: oct, n: f, U: n.o, F: n.t === 'd' ? 'directory' : 'regular file', y: new Date(n.mt).toISOString() })[k]) + '\n'); return; } c.out(`  File: ${f}${n.to ? ' -> ' + n.to : ''}\n  Size: ${c.fs.size(n)}\tBlocks: ${Math.ceil(c.fs.size(n) / 512)}\tIO Block: 4096   ${{ d: 'directory', l: 'symbolic link', f: 'regular file' }[n.t]}\nAccess: (${oct.padStart(4, '0')}/${modeStr(n)})  Uid: (${String(u).padStart(5)}/${n.o.padStart(8)})   Gid: (${String(u).padStart(5)}/${n.o.padStart(8)})\nModify: ${dateFmt(new Date(n.mt), '%F %T %z')}\n`); }); },
  file(c) { return each(c, opts(c.args)._, 'cannot open', (f, p) => { const n = c.fs.resolve(p, { user: c.user, follow: false }).node, d = n.d || ''; c.out(`${f}: ${n.t === 'd' ? 'directory' : n.t === 'l' ? 'symbolic link to ' + n.to : n.dev ? 'character special' : !d ? 'empty' : d.startsWith('data:image/') ? d.slice(11, 14).toUpperCase() + ' image data' : d.startsWith('SPRIGTAR') ? 'gzip compressed data (practice archive)' : /^#!.*(sh)\b/.test(d) ? 'Bourne-Again shell script, ASCII text executable' : /^\s*[{[]/.test(d) ? 'JSON text data' : /[^\x00-\x7f]/.test(d) ? 'Unicode text, UTF-8 text' : 'ASCII text'}\n`); }); },
  du(c) { const o = opts(c.args, 'd:', { 'human-readable': 'h', summarize: 's', 'max-depth': 'd' }), f = b => o.h ? human(b) : String(Math.ceil(b / 1024)); return each(c, o._.length ? o._ : ['.'], 'cannot access', (a, p) => { const go = (n, l, d) => { if (n.t === 'd' && !o.s) for (const k of Object.keys(n.c)) if (n.c[k].t === 'd' || o.a) go(n.c[k], l.replace(/\/$/, '') + '/' + k, d + 1); if (!(o.d != null && d > +o.d)) c.out(`${f(c.fs.du(n))}\t${l}\n`); }; go(c.fs.resolve(p, { user: c.user }).node, a, 0); }); },
  df(c) { const h = opts(c.args).h, used = 11.4e6 + c.fs.du(c.fs.root) / 1024, R = [['tmpfs', 801024, 1840, '/run'], [who.live ? '/cow' : '/dev/' + rootPart().n, who.live ? 4005120 : Math.round(rootPart().size * 1046000), who.live ? 210000 : used, '/'], ['tmpfs', 4005120, 0, '/dev/shm'], ['/dev/sda1', 523248, 6220, '/boot/efi']], f = k => h ? human(k * 1024) : String(Math.round(k)); c.out(`Filesystem     ${h ? ' Size  Used Avail' : '1K-blocks     Used Available'} Use% Mounted on\n`); for (const [n, s, u, m] of R) c.out(`${n.padEnd(14)} ${f(s).padStart(h ? 5 : 9)} ${f(u).padStart(h ? 5 : 8)} ${f(s - u).padStart(h ? 5 : 9)} ${(Math.ceil(u / s * 100) + '%').padStart(4)} ${m}\n`); },
  async find(c) {
    const a = [...c.args], roots = []; while (a.length && !/^[-!(]/.test(a[0])) roots.push(a.shift());
    let p = 0, acted = false, maxd = Infinity, mind = 0; const st = [];
    const one = () => {
      const k = a[p++], v = () => { if (p >= a.length) throw new Error(`missing argument to '${k}'`); return a[p++]; };
      switch (k) {
        case '!': case '-not': { const f = one(); return async x => !await f(x); }
        case '(': { const f = or(); p++; return f; }
        case '-name': case '-iname': { const r = globRe(v(), true, true), q = k === '-iname' ? new RegExp(r.source, 'i') : r; return x => q.test(x.n); }
        case '-path': { const r = globRe(v(), true, true); return x => r.test(x.l); }
        case '-type': { const t = v(); return x => x.node.t === t; }
        case '-maxdepth': maxd = +v(); return () => true; case '-mindepth': mind = +v(); return () => true;
        case '-empty': return x => x.node.t === 'd' ? !Object.keys(x.node.c).length : !c.fs.size(x.node);
        case '-size': { const m = /^([-+]?)(\d+)([ckMG]?)$/.exec(v()); if (!m) throw new Error('invalid -size'); const u = { c: 1, k: 1024, M: 1048576, G: 2 ** 30, '': 512 }[m[3]]; return x => { const s = Math.ceil(c.fs.size(x.node) / u); return m[1] === '+' ? s > +m[2] : m[1] === '-' ? s < +m[2] : s === +m[2]; }; }
        case '-mtime': case '-mmin': { const s = v(), n = Math.abs(+s), u = k === '-mmin' ? 6e4 : 864e5; return x => { const d = (Date.now() - x.node.mt) / u; return s[0] === '-' ? d < n : s[0] === '+' ? d > n : Math.floor(d) === n; }; }
        case '-user': { const u = v(); return x => x.node.o === u; }; case '-perm': { const m = parseInt(v().replace(/^[-/]/, ''), 8); return x => (x.node.m & m) === m; }
        case '-print': acted = true; return x => { c.out(x.l + '\n'); return true; }; case '-print0': acted = true; return x => { c.out(x.l + '\0'); return true; }
        case '-delete': acted = true; return x => { st.push(x.p); return true; }
        case '-exec': { acted = true; const cmd = []; while (a[p] !== ';' && a[p] !== '+') { if (p >= a.length) throw new Error("missing argument to '-exec'"); cmd.push(a[p++]); } const plus = a[p++] === '+', acc = []; if (plus) { many.push(async () => { if (acc.length) await c.sh.invoke(cmd.flatMap(w => w === '{}' ? acc : [w]), c.io); }); return x => { acc.push(x.l); return true; }; } return async x => !await c.sh.invoke(cmd.map(w => w.replaceAll('{}', x.l)), c.io); }
        default: throw new Error(`unknown predicate '${k}'`);
      }
    }, many = [];
    const and = () => { const f = [one()]; while (p < a.length && !['-o', '-or', ')'].includes(a[p])) { if (a[p] === '-a' || a[p] === '-and') p++; f.push(one()); } return async x => { for (const g of f) if (!await g(x)) return false; return true; }; };
    const or = () => { const f = [and()]; while (a[p] === '-o' || a[p] === '-or') { p++; f.push(and()); } return async x => { for (const g of f) if (await g(x)) return true; return false; }; };
    let test = () => true; try { if (a.length) test = or(); } catch (e) { return err(c, e.message); }
    let rc = 0;
    for (const r of roots.length ? roots : ['.']) {
      const base = c.sh.path(r), hits = []; if (!c.fs.get(base, { user: c.user })) { rc = err(c, `'${r}': No such file or directory`); continue; }
      walk(c.fs, base, c.user, (q, node, d) => { const l = q === base ? r : (r.replace(/\/$/, '')) + q.slice(base === '/' ? 0 : base.length); if (!node) { rc = err(c, `'${l}': Permission denied`); return; } if (d >= mind && d <= maxd) hits.push({ p: q, l, n: basename(q), node }); return d < maxd; });
      for (const x of hits) { await c.sh.tick(); if (await test(x) && !acted) c.out(x.l + '\n'); }
    }
    for (const m of many) await m(); for (const q of st.reverse()) try { c.fs.remove(q, c.user); } catch (e) { rc = err(c, `cannot delete '${q}': ${e.message}`); }
    return rc;
  },
  locate(c) { const q = opts(c.args)._[0]; if (!q) return err(c, 'no pattern to search for specified'); let n = 0; walk(c.fs, '/', c.user, (p, x) => { if (x && p.includes(q)) { n++; c.out(p + '\n'); } }); return n ? 0 : 1; },
  tree(c) { const o = opts(c.args, 'L:'), r = o._[0] || '.', p = c.sh.path(r); if (!c.fs.isDir(p)) { c.out(`${r}  [error opening dir]\n`); return 2; } let d = 0, f = 0; const paint = (n, x) => c.tty && x.t === 'd' ? col('1;34', n) : c.tty && x.t === 'f' && x.m & 0o111 ? col('1;32', n) : n; c.out(paint(r, c.fs.get(p)) + '\n'); const go = (q, pre, lv) => { if (o.L && lv > +o.L) return; let l = []; try { l = c.fs.list(q, c.user); } catch { return; } l = l.filter(n => o.a || n[0] !== '.').filter(n => !o.d || c.fs.isDir(join(q, n))); l.forEach((n, i) => { const x = c.fs.get(join(q, n), { follow: false }), last = i === l.length - 1; c.out(`${pre}${last ? '└── ' : '├── '}${paint(n, x)}${x.to ? ' -> ' + x.to : ''}\n`); if (x.t === 'd') { d++; go(join(q, n), pre + (last ? '    ' : '│   '), lv + 1); } else f++; }); }; go(p, '', 1); c.out(`\n${d} director${d === 1 ? 'y' : 'ies'}${o.d ? '' : `, ${f} file${f === 1 ? '' : 's'}`}\n`); },
  chmod(c) { const a = c.args.filter(x => !/^-[Rvf]+$/.test(x)), R = c.args.some(x => /^-\w*R/.test(x)), [m, ...f] = a; if (!f.length) return need(c); return each(c, f, 'cannot access', (_, p) => { c.fs.resolve(p, { user: c.user }); walk(c.fs, c.fs.resolve(p).path, c.user, (q, n) => { if (!n) return; if (c.user !== 'root' && n.o !== c.user) throw new Error('Operation not permitted'); n.m = parseMode(m, n.m, n.t === 'd'); return !!R; }); c.fs.changed(); }); },
  chown(c) { const o = opts(c.args), [u, ...f] = o._; if (!f.length) return need(c); const name = u.split(':')[0]; if (name && !['root', who.user].includes(name) && !c.fs.read('/etc/passwd', 'root').includes(`\n${name}:`)) return err(c, `invalid user: '${u}'`); return each(c, f, 'changing ownership of', (_, p) => { if (c.user !== 'root') throw new Error('Operation not permitted'); c.fs.resolve(p); walk(c.fs, p, c.user, (q, n) => { if (n && name) n.o = name; return !!o.R; }); c.fs.changed(); }); },
  chgrp(c) { return c.args.length < 2 ? need(c) : c.user === 'root' ? 0 : err(c, `changing group of '${c.args[1]}': Operation not permitted`); },
  umask(c) { if (c.args[0]) c.fs.umask = parseInt(c.args[0], 8) || 0; else c.out(c.fs.umask.toString(8).padStart(4, '0') + '\n'); },
  mktemp(c) { const o = opts(c.args), p = '/tmp/tmp.' + Math.random().toString(36).slice(2, 12); if (o.d) c.fs.mkdir(p, c.user); else c.fs.write(p, '', c.user, { mode: 0o600 }); c.out(p + '\n'); },
  truncate(c) { const o = opts(c.args, 's:', { size: 's' }); return each(c, o._, 'cannot open', (f, p) => { const d = c.fs.exists(p) ? c.fs.read(p, c.user) : '', n = +o.s || 0; c.fs.write(p, d.slice(0, n).padEnd(Math.min(n, 1e6), '\0'), c.user); }); },

  async cat(c) { const o = opts(c.args, '', { number: 'n' }); let n = 0; return inputs(c, o._, d => { if (!o.n && !o.A && !o.b && !o.E) return c.out(d); lines(d).forEach(l => c.out((o.b ? l ? String(++n).padStart(6) + '\t' : '' : o.n ? String(++n).padStart(6) + '\t' : '') + (o.A ? l.replace(/\t/g, '^I') : l) + (o.A || o.E ? '$' : '') + '\n')); }); },
  tac(c) { return inputs(c, c.args, d => c.out(lines(d).reverse().map(l => l + '\n').join(''))); },
  head(c) { const o = opts(c.args, 'n:c:', { lines: 'n', bytes: 'c' }), n = +nArg(c, o); return inputs(c, o._, (d, f) => { if (o._.length > 1) c.out(`==> ${f} <==\n`); c.out(o.c ? d.slice(0, +o.c) : d.split(/(?<=\n)/).slice(0, n).join('')); }); },
  async tail(c) {
    const o = opts(c.args, 'n:c:', { lines: 'n', bytes: 'c', follow: 'f' }), raw = nArg(c, o), n = raw[0] === '+' ? null : Math.abs(+raw);
    const rc = await inputs(c, o._, (d, f) => { if (o._.length > 1) c.out(`==> ${f} <==\n`); const l = d ? d.split(/(?<=\n)/) : []; c.out(o.c ? d.slice(-o.c) : (n === null ? l.slice(+raw - 1) : n ? l.slice(-n) : []).join('')); });
    if (o.f && o._[0] && !rc) { const p = c.sh.path(o._[0]); let len = c.fs.read(p, c.user).length; for (;;) { await c.sh.sleep(300); const d = c.fs.read(p, c.user); if (d.length > len) c.out(d.slice(len)); len = d.length; } }
    return rc;
  },
  echo(c) { let a = c.args, n = false, e = false; while (/^-[neE]+$/.test(a[0] || '')) { if (a[0].includes('n')) n = true; if (a[0].includes('e')) e = true; a = a.slice(1); } const s = a.join(' '); c.out((e ? cEscapes(s) : s) + (n ? '' : '\n')); },
  printf(c) { if (!c.args.length) return err(c, 'usage: printf format [arguments]', 2); c.out(printf(c.args[0], c.args.slice(1))); },
  async grep(c) {
    const o = opts(c.args, 'e:A:B:C:m:', { 'ignore-case': 'i', invert: 'v', 'invert-match': 'v', count: 'c', recursive: 'r', 'line-number': 'n', 'fixed-strings': 'F', 'extended-regexp': 'E', 'word-regexp': 'w', 'only-matching': 'o', quiet: 'q', 'files-with-matches': 'l' });
    const pat = o.e ?? o._.shift(); if (pat == null) { c.err('Usage: grep [OPTION]... PATTERNS [FILE]...\n'); return 2; }
    let src = o.F || c.name === 'fgrep' ? pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : toRe(pat, o.E || o.P || c.name === 'egrep'); if (o.w) src = `\\b(?:${src})\\b`; if (o.x) src = `^(?:${src})$`;
    let re; try { re = new RegExp(src, 'g' + (o.i ? 'i' : '')); } catch { return err(c, `invalid regular expression: ${pat}`, 2); }
    const rec = o.r || o.R, files = []; for (const f of o._.length ? o._ : rec ? ['.'] : []) { const p = c.sh.path(f); if (c.fs.isDir(p)) { if (rec) walk(c.fs, p, c.user, (q, n) => { if (n?.t === 'f') files.push(f.replace(/\/$/, '') + q.slice(p === '/' ? 0 : p.length)); }); else c.err(`grep: ${f}: Is a directory\n`); } else files.push(f); }
    if (rec && !files.length) return 1;
    const color = o.color !== 'never' && (c.tty || o.color === 'always'), many = (files.length > 1 || rec) && !o.h, B = +(o.B ?? o.C ?? 0), A = +(o.A ?? o.C ?? 0); let hit = false;
    const rc = await inputs(c, files, (d, f) => {
      const L = lines(d), ok = L.map(l => { re.lastIndex = 0; return re.test(l) !== !!o.v; }); let n = 0, last = -1; const idx = []; ok.forEach((x, i) => { if (x && !(o.m && n >= +o.m)) { n++; idx.push(i); } });
      if (n) hit = true; const name = many || o.H ? color ? col(35, f) + col(36, ':') : f + ':' : ''; if (o.q) return; if (o.l) { if (n) c.out(f + '\n'); return; } if (o.L) { if (!n) c.out(f + '\n'); return; } if (o.c) { c.out(name + n + '\n'); return; }
      const put = (i, m) => { if (i <= last) return; if ((A || B) && last >= 0 && i > last + 1) c.out('--\n'); last = i; const num = o.n ? (color ? col(32, i + 1) + col(36, m ? ':' : '-') : i + 1 + (m ? ':' : '-')) : ''; c.out(name + num + (color && m && !o.v ? L[i].replace(re, x => x ? col('1;31', x) : '') : L[i]) + '\n'); };
      for (const i of idx) { if (o.o) { for (const m of L[i].matchAll(re)) if (m[0]) c.out(name + (o.n ? i + 1 + ':' : '') + (color ? col('1;31', m[0]) : m[0]) + '\n'); continue; } for (let k = Math.max(0, i - B); k < i; k++) put(k, ok[k]); put(i, true); for (let k = i + 1; k <= Math.min(L.length - 1, i + A); k++) put(k, ok[k]); }
    });
    return rc ? 2 : hit ? 0 : 1;
  },
  async sed(c) { return sed(c, inputs, opts); },
  async awk(c) { return awk(c, inputs, opts, printf); },
  async sort(c) {
    const o = opts(c.args, 'k:t:o:', { reverse: 'r', unique: 'u', 'numeric-sort': 'n', key: 'k' }); let L = []; const rc = await inputs(c, o._, d => L.push(...lines(d)));
    const m = /^(\d+)(?:\.\d+)?([nrhf]*)(?:,(\d+)?([nrhf]*))?/.exec(o.k || ''), fl = (m?.[2] || '') + (m?.[4] || ''), num = o.n || fl.includes('n'), hu = o.h || fl.includes('h'), rev = !!o.r !== fl.includes('r') || o.r;
    const key = l => { if (!m) return l; const f = o.t ? l.split(o.t) : l.trim().split(/\s+/); return f.slice(m[1] - 1, m[3] ? +m[3] : undefined).join(o.t || ' '); }, hv = s => { const x = /^\s*([\d.]+)([KMGT]?)/i.exec(s); return x ? x[1] * 1024 ** ' KMGT'.indexOf(x[2].toUpperCase() || ' ') : 0; };
    const cmp = (a, b) => { const x = key(a), y = key(b); const r = hu ? hv(x) - hv(y) : num ? (parseFloat(x) || 0) - (parseFloat(y) || 0) : o.f ? x.toLowerCase().localeCompare(y.toLowerCase()) : x.localeCompare(y); return r; };
    if (o.R) L = L.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]); else L.sort((a, b) => (cmp(a, b) || (o.u ? 0 : a.localeCompare(b))) * (rev ? -1 : 1)); if (o.u) L = L.filter((l, i) => !i || cmp(l, L[i - 1])); const s = L.map(l => l + '\n').join(''); if (o.o) c.fs.write(c.sh.path(o.o), s, c.user); else c.out(s); return rc;
  },
  uniq(c) { const o = opts(c.args, 'f:', { count: 'c', repeated: 'd', unique: 'u' }); return inputs(c, o._.slice(0, 1), d => { const g = []; for (const l of lines(d)) { const k = o.i ? l.toLowerCase() : l; if (g.length && g.at(-1).k === k) g.at(-1).n++; else g.push({ k, l, n: 1 }); } g.filter(x => o.d ? x.n > 1 : o.u ? x.n === 1 : true).forEach(x => c.out((o.c ? String(x.n).padStart(7) + ' ' : '') + x.l + '\n')); }); },
  async wc(c) { const o = opts(c.args, '', { lines: 'l', words: 'w', bytes: 'c', chars: 'm' }), all = !o.l && !o.w && !o.c && !o.m, T = [0, 0, 0], show = (v, f) => { const x = [all || o.l ? v[0] : null, all || o.w ? v[1] : null, all || o.c || o.m ? v[2] : null].filter(y => y !== null); c.out(x.map(y => x.length > 1 ? String(y).padStart(4) : y).join(' ') + (f === '-' ? '' : ' ' + f) + '\n'); }; const rc = await inputs(c, o._, (d, f) => { const v = [(d.match(/\n/g) || []).length, (d.match(/\S+/g) || []).length, o.m ? d.length : new TextEncoder().encode(d).length]; v.forEach((x, i) => { T[i] += x; }); show(v, f); }); if (o._.length > 1) show(T, 'total'); return rc; },
  cut(c) { const o = opts(c.args, 'd:f:c:b:', { delimiter: 'd', fields: 'f', characters: 'c' }), sp = o.f || o.c || o.b; if (!sp) return err(c, 'you must specify a list of bytes, characters, or fields'); const R = sp.split(',').map(r => { const m = /^(\d*)(-?)(\d*)$/.exec(r) || []; return [+m[1] || 1, m[2] ? +m[3] || Infinity : +m[1]]; }), pick = i => R.some(([a, b]) => i >= a && i <= b), D = o.d ?? '\t'; return inputs(c, o._, d => lines(d).forEach(l => { if (!o.f) return c.out([...l].filter((_, i) => pick(i + 1)).join('') + '\n'); if (!l.includes(D)) { if (!o.s) c.out(l + '\n'); return; } c.out(l.split(D).filter((_, i) => pick(i + 1)).join(D) + '\n'); })); },
  async tr(c) { const o = opts(c.args), X = s => { s = cEscapes(s || '').replace(/\[:(\w+):\]/g, (_, k) => ({ upper: 'A-Z', lower: 'a-z', digit: '0-9', alpha: 'A-Za-z', alnum: 'A-Za-z0-9', space: ' \t\n\r', punct: '!-/:-@[-`{-~' })[k] || ''); let r = ''; for (let i = 0; i < s.length; i++) if (s[i + 1] === '-' && s[i + 2]) { for (let k = s.charCodeAt(i); k <= s.charCodeAt(i + 2); k++) r += String.fromCharCode(k); i += 2; } else r += s[i]; return r; }, a = X(o._[0]), b = X(o._[1]), has = ch => a.includes(ch) !== !!(o.c || o.C), d = await c.in.all(); let r = '', prev = null; for (const ch of d) { if (o.d) { if (!has(ch)) r += ch; continue; } let x = ch, h = has(ch); if (h && b) x = o.c || o.C ? b.at(-1) : b[Math.min(a.indexOf(ch), b.length - 1)]; if (o.s && h && x === prev) continue; r += x; prev = h ? x : null; } c.out(r); },
  async paste(c) { const o = opts(c.args, 'd:'), F = []; const rc = await inputs(c, o._, d => F.push(lines(d))), D = cEscapes(o.d ?? '\t'); if (o.s) F.forEach(f => c.out(f.join(D) + '\n')); else for (let i = 0; i < Math.max(...F.map(f => f.length)); i++) c.out(F.map(f => f[i] ?? '').join(D) + '\n'); return rc; },
  rev(c) { return inputs(c, c.args, d => lines(d).forEach(l => c.out([...l].reverse().join('') + '\n'))); },
  nl(c) { let n = 0; return inputs(c, opts(c.args)._, d => lines(d).forEach(l => c.out(l ? `${String(++n).padStart(6)}\t${l}\n` : '\n'))); },
  fold(c) { const o = opts(c.args, 'w:'), w = +o.w || 80; return inputs(c, o._, d => lines(d).forEach(l => { if (o.s) l = l.replace(new RegExp(`(.{1,${w}})(\\s|$)`, 'g'), '$1\n').replace(/\n$/, ''); else l = l.replace(new RegExp(`(.{${w}})(?=.)`, 'g'), '$1\n'); c.out(l + '\n'); })); },
  async tee(c) { const o = opts(c.args, '', { append: 'a' }), d = await c.in.all(); c.out(d); return each(c, o._, 'cannot open', (f, p) => c.fs.write(p, d, c.user, { append: o.a })); },
  diff(c) { const o = opts(c.args, 'U:'), [a, b] = o._; if (!b) return need(c); let x, y; try { x = c.fs.read(c.sh.path(a), c.user); y = c.fs.read(c.sh.path(b), c.user); } catch (e) { return err(c, e.message, 2); } if (x === y) return 0; if (o.q) { c.out(`Files ${a} and ${b} differ\n`); return 1; } if (o.u) { c.out(unified(x, y, a, b, c.tty)); return 1; } const d = lcs(lines(x), lines(y)); for (let i = 0; i < d.length;) { if (d[i][0] === ' ') { i++; continue; } const g = []; while (d[i] && d[i][0] !== ' ') g.push(d[i++]); const m = g.filter(z => z[0] === '-'), p = g.filter(z => z[0] === '+'), r = (s, n) => n > 1 ? `${s},${s + n - 1}` : s; c.out(`${m.length ? r(m[0][2] + 1, m.length) : g[0][2]}${m.length && p.length ? 'c' : m.length ? 'd' : 'a'}${p.length ? r(p[0][3] + 1, p.length) : g[0][3]}\n`); m.forEach(z => c.out(`< ${z[1]}\n`)); if (m.length && p.length) c.out('---\n'); p.forEach(z => c.out(`> ${z[1]}\n`)); } return 1; },
  cmp(c) { const [a, b] = opts(c.args)._; if (!b) return need(c); const x = c.fs.read(c.sh.path(a), c.user), y = c.fs.read(c.sh.path(b), c.user); if (x === y) return 0; let i = 0; while (x[i] === y[i]) i++; c.out(`${a} ${b} differ: byte ${i + 1}, line ${x.slice(0, i).split('\n').length}\n`); return 1; },
  async comm(c) { const o = opts(c.args), F = []; await inputs(c, o._, d => F.push(lines(d))); if (F.length < 2) return need(c); const [a, b] = F; let i = 0, j = 0; const p = (k, s) => { if (!o[k]) c.out('\t'.repeat([1, 2, 3].filter(x => x < k && !o[x]).length) + s + '\n'); }; while (i < a.length || j < b.length) if (j >= b.length || (i < a.length && a[i] < b[j])) p(1, a[i++]); else if (i >= a.length || b[j] < a[i]) p(2, b[j++]); else { p(3, a[i++]); j++; } },
  column(c) { const o = opts(c.args, 's:'); return inputs(c, o._, d => { const L = lines(d); if (!o.t) return c.out(columns(L, c.term?.cols)); const R = L.map(l => o.s ? l.split(o.s) : l.trim().split(/\s+/)), W = []; R.forEach(r => r.forEach((x, i) => { W[i] = Math.max(W[i] || 0, x.length); })); R.forEach(r => c.out(r.map((x, i) => i < r.length - 1 ? x.padEnd(W[i] + 2) : x).join('') + '\n')); }); },
  async xargs(c) { const a = [...c.args]; let n = Infinity, I = null, z = false; while (a[0]?.[0] === '-') { const k = a.shift(); if (k === '-n') n = +a.shift(); else if (/^-n\d/.test(k)) n = +k.slice(2); else if (k === '-I') I = a.shift(); else if (k === '-0') z = true; else if (k === '-P') a.shift(); } if (!a.length) a.push('echo'); const d = await c.in.all(), it = z ? d.split('\0').filter(Boolean) : I ? lines(d).filter(Boolean) : (d.match(/'[^']*'|"[^"]*"|(?:\\.|\S)+/g) || []).map(x => x.replace(/^(['"])([^]*)\1$/, '$2').replace(/\\(.)/g, '$1')); let rc = 0; if (I) for (const x of it) rc ||= await c.sh.invoke(a.map(w => w.replaceAll(I, x)), c.io); else if (!it.length) rc = await c.sh.invoke(a, c.io); else for (let i = 0; i < it.length; i += n) { rc ||= await c.sh.invoke([...a, ...it.slice(i, n === Infinity ? undefined : i + n)], c.io); if (n === Infinity) break; } return rc ? 123 : 0; },
  async seq(c) { const o = opts(c.args.map(x => /^-\d/.test(x) ? '\0' + x : x), 's:'), a = o._.map(x => +x.replace('\0', '')); if (!a.length || a.some(isNaN)) return need(c); const [f, st, l] = a.length === 1 ? [1, 1, a[0]] : a.length === 2 ? [a[0], 1, a[1]] : a; if (!st) return err(c, 'invalid Zero increment value'); const dp = Math.max(...a.map(x => (String(x).split('.')[1] || '').length)), r = []; for (let i = 0, x = f; st > 0 ? x <= l + 1e-9 : x >= l - 1e-9; x = f + ++i * st) { r.push(x.toFixed(dp)); if (r.length > 1e6) break; if (i % 5000 === 0) await c.sh.tick(); } const w = o.w ? Math.max(...r.map(x => x.length)) : 0; if (r.length) c.out(r.map(x => x.padStart(w, '0')).join(o.s ?? '\n') + '\n'); },
  async shuf(c) { const o = opts(c.args, 'n:i:'); let L = []; if (o.i) { const [a, b] = o.i.split('-').map(Number); for (let i = a; i <= b; i++) L.push(String(i)); } else if (o.e) L = o._; else await inputs(c, o._, d => L.push(...lines(d))); for (let i = L.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [L[i], L[j]] = [L[j], L[i]]; } c.out(L.slice(0, o.n ?? L.length).map(l => l + '\n').join('')); },
  strings(c) { return inputs(c, c.args, d => (d.match(/[\x20-\x7e]{4,}/g) || []).forEach(s => c.out(s + '\n'))); },
  xxd(c) { return inputs(c, opts(c.args)._, d => { const b = new TextEncoder().encode(d); for (let i = 0; i < b.length; i += 16) { const r = [...b.slice(i, i + 16)]; let h = ''; r.forEach((x, k) => { h += x.toString(16).padStart(2, '0') + (k % 2 ? ' ' : ''); }); c.out(`${i.toString(16).padStart(8, '0')}: ${h.padEnd(40)} ${r.map(x => x > 31 && x < 127 ? String.fromCharCode(x) : '.').join('')}\n`); } }); },
  base64(c) { const o = opts(c.args, 'w:', { decode: 'd' }); return inputs(c, o._, d => c.out(o.d ? b64.dec(d) : b64.enc(d).replace(o.w === '0' ? /$^/ : /(.{76})(?=.)/g, '$1\n') + '\n')); },
  md5sum: c => hash(c, 'MD5'), sha1sum: c => hash(c, 'SHA-1'), sha256sum: c => hash(c, 'SHA-256'), sha512sum: c => hash(c, 'SHA-512'),
  split(c) { const o = opts(c.args, 'l:'), n = +o.l || 1000; return inputs(c, o._.slice(0, 1), d => { const L = lines(d); for (let i = 0, k = 0; i < L.length; i += n, k++) c.fs.write(c.sh.path((o._[1] || 'x') + String.fromCharCode(97 + Math.floor(k / 26), 97 + k % 26)), L.slice(i, i + n).join('\n') + '\n', c.user); }); },

  test(c) { try { return testExpr(c, c.args) ? 0 : 1; } catch (e) { return err(c, e.message, 2); } },
  '['(c) { if (c.args.at(-1) !== ']') return err(c, "missing `]'", 2); return commands.test({ ...c, args: c.args.slice(0, -1) }); },
  '[['(c) { return commands.test({ ...c, args: c.args.slice(0, -1) }); },
  true: () => 0, false: () => 1, ':': () => 0,
  expr(c) { const a = c.args; if (a.length === 3 && ['=', '!=', '<', '>', '<=', '>='].includes(a[1]) && a.some((x, i) => i !== 1 && isNaN(x))) { const v = a[1] === '=' ? a[0] === a[2] : a[1] === '!=' ? a[0] !== a[2] : a[1] === '<' ? a[0] < a[2] : a[0] > a[2]; c.out(+v + '\n'); return v ? 0 : 1; } if (a[0] === 'length') { c.out((a[1] || '').length + '\n'); return; } const v = arith(a.map(x => x === '=' ? '==' : x).join(' '), c.sh); c.out(v + '\n'); return v ? 0 : 1; },
  let(c) { let v = 0; for (const a of c.args) v = arith(a, c.sh); return v ? 0 : 1; },
  async bc(c) { const o = opts(c.args); let scale = o.l ? 20 : 0; if (c.in.tty) c.out('Type a sum and press Enter. Ctrl+D to quit.\n'); const V = {}; let l; while ((l = await c.in.line()) !== null) for (let e of l.split(';')) { e = e.trim(); if (!e) continue; if (e === 'quit') return; let m; if ((m = /^scale\s*=\s*(\d+)$/.exec(e))) { scale = +m[1]; continue; } let as = null; if ((m = /^([a-z]\w*)\s*=(?!=)\s*(.+)$/.exec(e))) { as = m[1]; e = m[2]; } try { const v = calc(e, V); if (as) V[as] = v; else if (!Number.isFinite(v)) c.err('Runtime error: Divide by zero\n'); else { let s = Number.isInteger(v) && !(e.includes('/') && scale) ? BigInt(v).toString() : (Math.trunc(v * 10 ** Math.min(scale, 15)) / 10 ** Math.min(scale, 15)).toFixed(e.includes('/') || e.includes('sqrt') ? Math.min(scale, 15) : (e.match(/\.(\d+)/)?.[1].length || 0)); c.out(s.replace(/^(-?)0\./, '$1.') + '\n'); } } catch { c.err('(standard_in) 1: syntax error\n'); } } },
  factor(c) { for (const a of c.args) { let n = +a; if (!Number.isSafeInteger(n) || n < 1) return err(c, `'${a}' is not a valid positive integer`); const r = []; for (let p = 2; p * p <= n; p++) while (n % p === 0) { r.push(p); n /= p; } if (n > 1) r.push(n); c.out(`${a}:${r.map(x => ' ' + x).join('')}\n`); } },

  async read(c) { const o = opts(c.args, 'p:t:n:'), v = o._.length ? o._ : ['REPLY']; const l = await c.in.line({ prompt: o.p || '', silent: o.s }); if (l === null) return 1; const f = v.length === 1 ? [l.trim()] : l.trim().split(/\s+/); v.forEach((n, i) => c.sh.setVar(n, i === v.length - 1 ? f.slice(i).join(' ') : f[i] ?? '')); },
  export(c) { if (!c.args.length || c.args[0] === '-p') { [...c.sh.exported].sort().forEach(k => c.out(`declare -x ${k}="${c.sh.getVar(k) ?? ''}"\n`)); return; } for (const a of c.args) { const [k, v] = a.split(/=([^]*)/); if (!/^[A-Za-z_]\w*$/.test(k)) return err(c, `\`${a}': not a valid identifier`); if (v != null) c.sh.setVar(k, v); c.sh.exported.add(k); } },
  local(c) { for (const a of c.args) { const [k, v] = a.split(/=([^]*)/); c.sh.setVar(k, v ?? ''); } }, declare: c => commands.local({ ...c, args: c.args.filter(a => a[0] !== '-') }), readonly: c => commands.local(c),
  unset(c) { for (const k of c.args) if (k[0] !== '-') { delete c.sh.vars[k]; delete c.sh.funcs[k]; } },
  set(c) { if (c.args[0] === '--') { c.sh.args = c.args.slice(1); return; } if (!c.args.length) Object.keys(c.sh.vars).sort().forEach(k => c.out(`${k}=${c.sh.vars[k]}\n`)); },
  shift(c) { c.sh.args = c.sh.args.slice(+c.args[0] || 1); },
  async env(c) { const a = [...c.args]; const sh = c.sh.fork(); while (/^\w+=/.test(a[0] || '')) { const [k, v] = a.shift().split(/=([^]*)/); sh.vars[k] = v; sh.exported.add(k); } if (a.length) return sh.invoke(a, c.io); [...sh.exported].forEach(k => c.out(`${k}=${sh.getVar(k) ?? ''}\n`)); },
  printenv(c) { if (!c.args.length) return commands.env(c); const v = c.sh.getVar(c.args[0]); if (v == null) return 1; c.out(v + '\n'); },
  alias(c) { const q = k => c.out(`alias ${k}='${c.sh.aliases[k]}'\n`); if (!c.args.length) Object.keys(c.sh.aliases).sort().forEach(q); for (const a of c.args) { const [k, v] = a.split(/=([^]*)/); if (v != null) c.sh.aliases[k] = v; else if (Object.hasOwn(c.sh.aliases, k)) q(k); else return err(c, `${k}: not found`); } },
  unalias(c) { if (c.args[0] === '-a') c.sh.aliases = {}; else for (const k of c.args) delete c.sh.aliases[k]; },
  history(c) { if (c.args[0] === '-c') { c.sh.history.length = 0; c.term?.saveHistory?.(); return; } const n = +c.args[0] || Infinity, H = c.sh.history; H.forEach((l, i) => { if (i >= H.length - n) c.out(`${String(i + 1).padStart(5)}  ${l}\n`); }); },
  async source(c) { if (!c.args[0]) return err(c, 'filename argument required', 2); const { parse } = await import('./shell.js'); return c.sh.exec(parse(c.fs.read(c.sh.path(c.args[0]), c.user)), c.io); },
  async eval(c) { const { parse } = await import('./shell.js'); return c.sh.exec(parse(c.args.join(' ')), c.io); },
  async bash(c) { const o = c.args; if (o[0] === '-c') { const sh = c.sh.fork(); sh.args = o.slice(3); const { parse } = await import('./shell.js'); try { return await sh.exec(parse(o[1] || ''), c.io); } catch (e) { if (e instanceof c.Flow) return e.n ?? 0; throw e; } } if (o[0] === '--version') { c.out('Practice shell, compatible with common bash syntax\n'); return; } const f = o.filter(x => x[0] !== '-' && x[0] !== '+'); if (f[0]) return c.sh.script(f[0], f.slice(1), c.io); if (!c.in.tty) return c.sh.run(await c.in.all(), { out: c.out, err: c.err }); c.out('You are already in a bash shell.\n'); },
  type(c) { let rc = 0; for (const n of c.args) if (c.sh.aliases[n]) c.out(`${n} is aliased to \`${c.sh.aliases[n]}'\n`); else if (c.sh.funcs[n]) c.out(`${n} is a function\n`); else if (BUILTINS.has(n)) c.out(`${n} is a shell builtin\n`); else if (c.sys.find(n)) c.out(`${n} is /usr/bin/${n}\n`); else { c.err(`bash: type: ${n}: not found\n`); rc = 1; } return rc; },
  which(c) { let rc = 0; for (const n of c.args) if (c.sys.find(n) && !BUILTINS.has(n)) c.out(`/usr/bin/${n}\n`); else rc = 1; return rc; },
  whereis(c) { for (const n of c.args) c.out(`${n}:${c.sys.find(n) ? ` /usr/bin/${n} /usr/share/man/man1/${n}.1.gz` : ''}\n`); },
  command(c) { if (c.args[0] === '-v') { const n = c.args[1]; if (!c.sys.find(n)) return 1; c.out((BUILTINS.has(n) ? n : '/usr/bin/' + n) + '\n'); return; } return c.sh.invoke(c.args, c.io); },
  async time(c) { const t = performance.now(), rc = c.args.length ? await c.sh.invoke(c.args, c.io) : 0, s = (performance.now() - t) / 1000, f = x => `${Math.floor(x / 60)}m${(x % 60).toFixed(3)}s`; c.err(`\nreal\t${f(s)}\nuser\t${f(s * .6)}\nsys\t${f(s * .1)}\n`); return rc; },
  async sleep(c) { let t = 0; for (const a of c.args) { const m = /^([\d.]+)([smhd]?)$/.exec(a); if (!m) return err(c, `invalid time interval '${a}'`); t += m[1] * { s: 1, '': 1, m: 60, h: 3600, d: 86400 }[m[2]]; } if (!c.args.length) return need(c); await c.sh.sleep(Math.min(t * 1000, 2 ** 31 - 1)); },
  async timeout(c) { const s = parseFloat(c.args[0]), sh = c.sh.fork(); sh.ctl = { aborted: false, hooks: new Set() }; const up = () => sh.interrupt(); c.sh.ctl.hooks.add(up); let hit = false; const t = setTimeout(() => { hit = true; sh.interrupt(); }, s * 1000); try { return await sh.invoke(c.args.slice(1), c.io); } catch (e) { if (hit && e instanceof Interrupt) return 124; throw e; } finally { clearTimeout(t); c.sh.ctl.hooks.delete(up); } },
  async yes(c) { const s = (c.args.join(' ') || 'y') + '\n'; if (!c.tty) { c.out(s.repeat(20000)); return; } for (;;) { c.out(s.repeat(20)); await c.sh.sleep(30); } },
  async watch(c) { const o = [...c.args]; let n = 2; while (o[0]?.[0] === '-') { const k = o.shift(); if (k === '-n') n = +o.shift(); else if (/^-n/.test(k)) n = +k.slice(2); } const cmd = o.join(' '); if (!cmd) return need(c); for (;;) { const s = await c.sh.capture(cmd); c.out('\x1b[2J' + `Every ${n.toFixed(1)}s: ${cmd}    (Ctrl+C to stop)\n\n` + s); await c.sh.sleep(Math.max(.2, n) * 1000); } },
  jobs(c) { for (const j of c.sh.jobs) c.out(`[${j.id}]${j === c.sh.jobs.at(-1) ? '+' : '-'}  ${j.state.padEnd(22)} ${j.cmd} &\n`); },
  async fg(c) { const j = c.args[0] ? c.sh.jobs.find(x => x.id === +c.args[0].replace('%', '')) : c.sh.jobs.at(-1); if (!j) { c.err('bash: fg: current: no such job\n'); return 1; } c.out(j.cmd + '\n'); const h = () => j.sh.interrupt(); c.sh.ctl.hooks.add(h); await j.promise; c.sh.ctl.hooks.delete(h); j.notify = false; c.sh.jobs.splice(c.sh.jobs.indexOf(j), 1); },
  bg() { return 0; }, async wait(c) { await Promise.all(c.sh.jobs.map(j => j.promise)); },
  clear(c) { c.out('\x1b[2J'); },
  date(c) { const o = opts(c.args, 'd:', { date: 'd' }), f = c.args.find(a => a[0] === '+'); let d = zoned(); if (o.d) { const m = /^([-+]?\d+)\s*(second|minute|hour|day|week|month|year)s?( ago)?$/.exec(o.d.trim()), n = m && +m[1] * (m[3] ? -1 : 1); if (o.d === 'tomorrow') d.setDate(d.getDate() + 1); else if (o.d === 'yesterday') d.setDate(d.getDate() - 1); else if (/^@\d+$/.test(o.d)) d = new Date(o.d.slice(1) * 1000); else if (m) ({ month: () => d.setMonth(d.getMonth() + n), year: () => d.setFullYear(d.getFullYear() + n) }[m[2]] || (() => { d = new Date(+d + n * { second: 1e3, minute: 6e4, hour: 36e5, day: 864e5, week: 6048e5 }[m[2]]); }))(); else if (!['now', 'today'].includes(o.d)) { d = new Date(/^\d{4}-\d\d-\d\d$/.test(o.d) ? o.d + 'T00:00' : o.d); if (isNaN(d)) return err(c, `invalid date '${o.d}'`); } } let F = f ? f.slice(1) : '%a %b %e %I:%M:%S %p %Z %Y'; if (who.tz && !o.d && who.tz !== Intl.DateTimeFormat().resolvedOptions().timeZone.replace('Calcutta', 'Kolkata')) { const nm = k => new Intl.DateTimeFormat('en-US', { timeZone: who.tz, timeZoneName: k }).formatToParts().find(x => x.type === 'timeZoneName').value, z = nm('longOffset').replace('GMT', '').replace(':', '') || '+0000', short = nm('short'); F = F.replace(/%Z/g, /^GMT[+-]/.test(short) ? z : short).replace(/%z/g, z).replace(/%s/g, Math.floor(Date.now() / 1000)); } c.out(dateFmt(d, F) + '\n'); },
  cal(c) { const a = opts(c.args)._.map(Number), t = new Date(), y = a.length ? a.at(-1) : t.getFullYear(), one = m => { const h = new Date(y, m, 1), n = new Date(y, m + 1, 0).getDate(), L = [h.toLocaleDateString('en-US', { month: 'long' }) + ' ' + y, 'Su Mo Tu We Th Fr Sa']; L[0] = ' '.repeat(Math.floor((20 - L[0].length) / 2)) + L[0]; let r = '   '.repeat(h.getDay()); for (let d = 1; d <= n; d++) { const now = c.tty && d === t.getDate() && m === t.getMonth() && y === t.getFullYear(); r += now ? col(7, String(d).padStart(2)) + ' ' : String(d).padStart(2) + ' '; if ((h.getDay() + d) % 7 === 0 || d === n) { L.push(r.replace(/ $/, '')); r = ''; } } return L.join('\n') + '\n'; }; if (a.length === 1) for (let m = 0; m < 12; m++) c.out(one(m) + '\n'); else c.out(one(a.length ? a[0] - 1 : t.getMonth())); },
  uptime(c) { const m = Math.floor((Date.now() - boot) / 6e4); c.out(opts(c.args).p ? `up ${m} minute${m === 1 ? '' : 's'}\n` : ` ${dateFmt(new Date(), '%T')} up ${m} min,  1 user,  load average: 0.21, 0.18, 0.11\n`); },
  free(c) { const o = opts(c.args), m = memInfo(), f = k => o.h ? human(k * 1024) + 'i' : String(o.m ? Math.round(k / 1024) : o.g ? Math.round(k / 1048576) : k), R = (n, a) => c.out(n.padEnd(8) + a.map(x => f(x).padStart(12)).join('') + '\n'); c.out(' '.repeat(8) + ['total', 'used', 'free', 'shared', 'buff/cache', 'available'].map(x => x.padStart(12)).join('') + '\n'); R('Mem:', [m.total, m.used, m.free, 214000, m.cache, m.free + m.cache]); R('Swap:', [m.swap, 0, m.swap]); },
};
async function transfer(c, op) {
  const o = opts(c.args, 't:', { recursive: 'r', archive: 'a', force: 'f', interactive: 'i', verbose: 'v', 'no-clobber': 'n' }), f = [...o._], dst = o.t || f.pop(), v = op === 'copy' ? 'copy' : 'move'; if (!f.length) return err(c, dst ? `missing destination file operand after '${dst}'` : 'missing file operand');
  const dp = c.sh.path(dst), isDir = c.fs.isDir(dp); if ((f.length > 1 || dst.endsWith('/')) && !isDir) return err(c, `target '${dst}': No such file or directory`); let rc = 0;
  for (const s of f) {
    const sp = c.sh.path(s), to = isDir ? join(dp, basename(sp)) : dp, n = c.fs.get(sp, { user: c.user, follow: op === 'copy' });
    if (!n) { rc = err(c, `cannot ${op === 'copy' ? 'stat' : 'stat'} '${s}': No such file or directory`); continue; }
    if (op === 'copy' && n.t === 'd' && !o.r && !o.R && !o.a) { rc = err(c, `-r not specified; omitting directory '${s}'`); continue; }
    if (c.fs.exists(to)) { if (o.n) continue; if (o.i && !/^y/i.test(await c.in.line({ prompt: `${c.name}: overwrite '${dst}'? ` }) || '')) continue; }
    try { c.fs[op](sp, to, c.user, o.a || o.p); if (o.v) c.out(`${op === 'move' ? 'renamed ' : ''}'${s}' -> '${isDir ? dst.replace(/\/$/, '') + '/' + basename(sp) : dst}'\n`); } catch (e) { rc = err(c, `cannot ${v} '${s}' to '${dst}': ${e.message}`); }
  }
  return rc;
}
// Safe expression evaluator used by bc and the calculator app.
export function calc(src, vars = {}) {
  const T = src.match(/\s+|\d*\.?\d+(?:e[-+]?\d+)?|[a-zA-Z_π]\w*|\*\*|[<>=!]=|[-+*/%^()<>!,]/g)?.filter(x => x.trim()) || []; if (T.join('') !== src.replace(/\s/g, '')) throw new Error('syntax'); let p = 0;
  const F = { sqrt: Math.sqrt, s: Math.sin, c: Math.cos, l: Math.log, e: Math.exp, a: Math.atan, sin: Math.sin, cos: Math.cos, tan: Math.tan, ln: Math.log, log: Math.log10, abs: Math.abs };
  const cmp = () => { let a = add(); while (/^([<>]|[<>=!]=)$/.test(T[p] || '')) { const o = T[p++], b = add(); a = +{ '<': a < b, '>': a > b, '<=': a <= b, '>=': a >= b, '==': a === b, '!=': a !== b }[o]; } return a; };
  const add = () => { let a = mul(); while (T[p] === '+' || T[p] === '-') a = T[p++] === '+' ? a + mul() : a - mul(); return a; };
  const mul = () => { let a = un(); while (['*', '/', '%'].includes(T[p])) { const o = T[p++], b = un(); a = o === '*' ? a * b : o === '/' ? a / b : a % b; } return a; };
  const un = () => { if (T[p] === '-') { p++; return -un(); } if (T[p] === '+') p++; return pow(); };
  const pow = () => { let a = atom(); while (T[p] === '!') { p++; let r = 1; for (let i = 2; i <= Math.min(a, 200); i++) r *= i; a = r; } if (T[p] === '^' || T[p] === '**') { p++; return a ** un(); } return a; };
  const atom = () => { const t = T[p++]; if (t === '(') { const v = cmp(); if (T[p++] !== ')') throw new Error('syntax'); return v; } if (/^[\d.]/.test(t || '')) return parseFloat(t); if (F[t] && T[p] === '(') return F[t](atom()); if (t === 'pi' || t === 'π') return Math.PI; if (t === 'e') return Math.E; if (/^[a-z]/i.test(t || '')) return vars[t] ?? 0; throw new Error('syntax'); };
  const v = cmp(); if (p < T.length) throw new Error('syntax'); return v;
}
const BUILTINS = new Set('cd pwd echo printf read export local declare readonly unset set shift alias unalias history source . eval type command jobs fg bg wait test [ [[ true false : let umask help exit logout return break continue'.split(' '));
Object.assign(commands, { dir: commands.ls, vdir: commands.ls, egrep: commands.grep, fgrep: commands.grep, sh: commands.bash, '.': commands.source, gawk: commands.awk, mawk: commands.awk, reset: commands.clear, hexdump: commands.xxd, updatedb: () => 0 }, extra);
export const builtinsDoc = BUILTINS;
