// Full-window terminal programs. Each draws rows of ANSI text through c.term.screen().
import { basename, memInfo, boot } from './vfs.js';
const inv = s => `\x1b[7m${s}\x1b[0m`, dim = s => `\x1b[2m${s}\x1b[0m`;
const plain = s => s.replace(/\x1b\[[\d;]*[a-zA-Z]/g, '');
const fit = (s, w) => s.length > w ? s.slice(0, w) : s.padEnd(w);
const vis = s => s.replace(/\t/g, '    ');
const caretAt = (l, x, w, on = true) => { const t = l + ' ', off = Math.max(0, x - w + 2), s = t.slice(off, off + w); const k = x - off; return on ? s.slice(0, k) + inv(s[k] ?? ' ') + s.slice(k + 1) : s; };

function load(c, name) {
  if (!name) return { L: [''], isNew: true };
  const p = c.sh.path(name); if (c.fs.isDir(p)) throw new Error(`${name} is a directory`); if (!c.fs.exists(p)) return { L: [''], isNew: true };
  const d = c.fs.read(p, c.user); const L = d.split('\n').map(vis); if (L.length > 1 && L.at(-1) === '') L.pop(); return { L, n: L.length };
}
const store = (c, name, L) => c.fs.write(c.sh.path(name), L.join('\n') + '\n', c.user);
// Shared cursor movement for both editors.
const clampCur = s => { s.y = Math.max(0, Math.min(s.L.length - 1, s.y)); s.x = Math.max(0, Math.min(s.L[s.y].length, s.x)); };
function type(s, k) {
  const l = s.L[s.y];
  if (k.startsWith('Paste:')) { const P = vis(k.slice(6).replace(/\r/g, '')).split('\n'), tail = l.slice(s.x); s.L[s.y] = l.slice(0, s.x) + P[0]; for (let i = 1; i < P.length; i++) s.L.splice(s.y + i, 0, P[i]); s.y += P.length - 1; s.x = s.L[s.y].length; s.L[s.y] += tail; }
  else if (k === 'Enter') { s.L[s.y] = l.slice(0, s.x); s.L.splice(s.y + 1, 0, l.slice(s.x)); s.y++; s.x = 0; }
  else if (k === 'Backspace') { if (s.x) { s.L[s.y] = l.slice(0, s.x - 1) + l.slice(s.x); s.x--; } else if (s.y) { s.x = s.L[s.y - 1].length; s.L[s.y - 1] += l; s.L.splice(s.y, 1); s.y--; } else return false; }
  else if (k === 'Delete') { if (s.x < l.length) s.L[s.y] = l.slice(0, s.x) + l.slice(s.x + 1); else if (s.y < s.L.length - 1) { s.L[s.y] += s.L[s.y + 1]; s.L.splice(s.y + 1, 1); } }
  else if (k === 'Tab') { s.L[s.y] = l.slice(0, s.x) + '    ' + l.slice(s.x); s.x += 4; }
  else if ([...k].length === 1) { s.L[s.y] = l.slice(0, s.x) + k + l.slice(s.x); s.x += k.length; }
  else return false; return true;
}
function move(s, k, page) {
  switch (k) {
    case 'ArrowUp': s.y--; break; case 'ArrowDown': s.y++; break; case 'ArrowLeft': if (s.x) s.x--; else if (s.y) { s.y--; s.x = Infinity; } break; case 'ArrowRight': if (s.x < s.L[s.y].length) s.x++; else if (s.y < s.L.length - 1) { s.y++; s.x = 0; } break;
    case 'Home': s.x = 0; break; case 'End': s.x = Infinity; break; case 'PageUp': s.y -= page; break; case 'PageDown': s.y += page; break; default: return false;
  } clampCur(s); return true;
}

export async function nano(c) {
  let name = c.args.find(a => a[0] !== '-' && a[0] !== '+') || ''; const f = load(c, name), s = { L: f.L, x: 0, y: 0, top: 0 }; let msg = f.isNew ? name ? '[ New File ]' : '' : `[ Read ${f.n} line${f.n === 1 ? '' : 's'} ]`, dirty = false, cut = []; const scr = c.term.screen();
  const draw = (prompt = null) => { const R = scr.rows, W = scr.cols, h = R - 4; if (s.y < s.top) s.top = s.y; if (s.y >= s.top + h) s.top = s.y - h + 1; const out = [inv(fit(`  nano    ${name || 'New Buffer'}${dirty ? '   Modified' : ''}`, W))]; for (let i = 0; i < h; i++) { const l = s.L[s.top + i]; out.push(l == null ? '' : s.top + i === s.y ? caretAt(l, s.x, W, prompt === null) : l.slice(0, W)); } out.push(prompt !== null ? inv(fit(prompt, W)) : msg ? ' '.repeat(Math.max(0, (W - msg.length) >> 1)) + inv(msg) : ''); const K = (a, b) => `${inv(a)} ${b}`.padEnd(26); out.push(K('^O', 'Save') + K('^W', 'Search') + K('^K', 'Cut line') + K('^C', 'Position')); out.push(K('^X', 'Exit') + K('^G', 'Help') + K('^U', 'Paste') + K('^Z', 'Undo')); scr.draw(out); };
  const ask = async (q, v = '') => { for (;;) { draw(q + v); const k = await scr.key(); if (k === 'Enter') return v; if (k === 'Ctrl+c' || k === 'Escape') return null; if (k === 'Backspace') v = v.slice(0, -1); else if ([...k].length === 1) v += k; } };
  const save = async () => { const n = await ask('File Name to Write: ', name); if (!n) { msg = '[ Cancelled ]'; return false; } try { store(c, n, s.L); name = n; dirty = false; msg = `[ Wrote ${s.L.length} line${s.L.length === 1 ? '' : 's'} ]`; return true; } catch (e) { msg = `[ Error writing ${n}: ${e.message} ]`; return false; } }; const undo = []; let find = '';
  try { for (;;) {
    draw(); const k = await scr.key(); msg = '';
    if (k === 'Ctrl+x') { if (!dirty) return 0; draw('Save modified buffer?  Y Yes   N No   ^C Cancel'); const a = await scr.key(); if (/^n$/i.test(a)) return 0; if (/^y$/i.test(a) && await save()) return 0; continue; }
    if (k === 'Ctrl+o' || k === 'Ctrl+s') { await save(); continue; } if (k === 'Ctrl+g') { msg = '[ Type to edit. ^O saves, ^X leaves. ^ means the Ctrl key. ]'; continue; } if (k === 'Ctrl+c') { msg = `[ line ${s.y + 1}/${s.L.length}, col ${s.x + 1} ]`; continue; }
    if (k === 'Ctrl+w') { const q = await ask('Search: ', find); if (q) { find = q; let i = 0; for (; i <= s.L.length; i++) { const y = (s.y + i) % s.L.length, x = s.L[y].indexOf(q, i ? 0 : s.x + 1); if (x >= 0) { s.y = y; s.x = x; break; } } if (i > s.L.length) msg = `[ "${q}" not found ]`; } continue; }
    if (k === 'Ctrl+z') { const u = undo.pop(); if (u) { s.L = u.L; s.x = u.x; s.y = u.y; } continue; } if (move(s, k, scr.rows - 5)) continue; const snap = { L: [...s.L], x: s.x, y: s.y };
    if (k === 'Ctrl+k') { cut = [s.L[s.y]]; s.L.splice(s.y, 1); if (!s.L.length) s.L = ['']; clampCur(s); s.x = 0; } else if (k === 'Ctrl+u') { s.L.splice(s.y, 0, ...cut); s.y += cut.length; } else if (!type(s, k)) continue; undo.push(snap); if (undo.length > 200) undo.shift(); dirty = true;
  } } finally { scr.close(); }
}

export async function vim(c) {
  let name = c.args.find(a => a[0] !== '-') || ''; const f = load(c, name), s = { L: f.L, x: 0, y: 0, top: 0 }; let mode = 'n', msg = name ? `"${name}" ${f.isNew ? '[New]' : f.n + 'L'}` : 'i to type. Ctrl+[ to stop typing. :q to quit', dirty = false, reg = [], pend = '', cnt = '', find = ''; const undo = [], redo = [], scr = c.term.screen();
  const snap = () => { undo.push({ L: [...s.L], x: s.x, y: s.y }); redo.length = 0; dirty = true; }; const draw = cmd => { const h = scr.rows - 1, W = scr.cols; if (s.y < s.top) s.top = s.y; if (s.y >= s.top + h) s.top = s.y - h + 1; const o = []; for (let i = 0; i < h; i++) { const l = s.L[s.top + i]; o.push(l == null ? '\x1b[34m~\x1b[0m' : s.top + i === s.y ? caretAt(l, s.x, W, cmd == null) : l.slice(0, W)); } const left = cmd ?? (mode === 'i' ? '-- INSERT --   (Ctrl+[ to stop)' : msg); o.push((mode === 'i' ? '\x1b[1m' : '') + fit(left, W - 14) + '\x1b[0m' + `${s.y + 1},${s.x + 1}`.padStart(12)); scr.draw(o); };
  const line = async p => { let v = ''; for (;;) { draw(p + v); const k = await scr.key(); if (k === 'Enter') return v; if (k === 'Escape' || k === 'Ctrl+[' || k === 'Ctrl+c') return null; if (k === 'Backspace') { if (!v) return null; v = v.slice(0, -1); } else if ([...k].length === 1) v += k; } };
  const seek = d => { if (!find) return; for (let i = 1; i <= s.L.length; i++) { const y = (s.y + d * i + s.L.length * 2) % s.L.length, x = s.L[y].indexOf(find); if (x >= 0) { s.y = y; s.x = x; return; } } msg = `E486: Pattern not found: ${find}`; };
  const word = d => { const flat = s.L[s.y]; if (d > 0) { const m = /^(\w+|[^\w\s]+|)\s*/.exec(flat.slice(s.x)); if (s.x + m[0].length >= flat.length && s.y < s.L.length - 1) { s.y++; s.x = /^\s*/.exec(s.L[s.y])[0].length; } else s.x += m[0].length; } else { if (!s.x && s.y) { s.y--; s.x = s.L[s.y].length; } const m = /(\w+|[^\w\s]+)\s*$/.exec(s.L[s.y].slice(0, s.x)); s.x = m ? m.index : 0; } };
  try { for (;;) {
    if (mode === 'n') s.x = Math.min(s.x, Math.max(0, s.L[s.y].length - 1)); draw(); const k = await scr.key();
    if (mode === 'i') { if (k === 'Escape' || k === 'Ctrl+[' || k === 'Ctrl+c') { mode = 'n'; if (s.x) s.x--; msg = ''; } else if (!move(s, k, scr.rows)) type(s, k); continue; }
    msg = ''; if (/^[1-9]$/.test(k) || (k === '0' && cnt)) { cnt += k; continue; } const n = Math.min(+cnt || 1, 9999), had = !!cnt; cnt = '';
    if (pend) { const p = pend + k; pend = ''; if (p === 'gg') { s.y = 0; s.x = 0; } else if (p === 'dd' || p === 'cc') { snap(); reg = s.L.splice(s.y, n); if (p === 'cc') { s.L.splice(s.y, 0, ''); mode = 'i'; } if (!s.L.length) s.L = ['']; clampCur(s); s.x = 0; } else if (p === 'yy') { reg = s.L.slice(s.y, s.y + n); msg = `${reg.length} line${reg.length > 1 ? 's' : ''} yanked`; } else if (p === 'dw' || p === 'cw') { snap(); const l = s.L[s.y], m = (p === 'dw' ? /^(\w+|[^\w\s]+|)\s*/ : /^(\w+|[^\w\s]+|\s+)/).exec(l.slice(s.x)); s.L[s.y] = l.slice(0, s.x) + l.slice(s.x + (m?.[0].length || 0)); if (p === 'cw') mode = 'i'; } else if (pend === '' && p[0] === 'r' && [...k].length === 1) { snap(); const l = s.L[s.y]; s.L[s.y] = l.slice(0, s.x) + k + l.slice(s.x + 1); } continue; }
    if (move(s, k, scr.rows - 2)) continue;
    switch (k) {
      case 'h': s.x = Math.max(0, s.x - n); break; case 'l': case ' ': s.x += n; clampCur(s); break; case 'j': s.y += n; clampCur(s); break; case 'k': s.y -= n; clampCur(s); break; case '0': s.x = 0; break; case '^': s.x = /^\s*/.exec(s.L[s.y])[0].length; break; case '$': s.x = Infinity; clampCur(s); break; case 'w': for (let i = 0; i < n; i++) word(1); break; case 'b': for (let i = 0; i < n; i++) word(-1); break; case 'e': word(1); break; case 'G': s.y = had ? n - 1 : s.L.length - 1; clampCur(s); break;
      case 'i': snap(); mode = 'i'; break; case 'a': snap(); mode = 'i'; s.x++; clampCur(s); break; case 'A': snap(); mode = 'i'; s.x = Infinity; clampCur(s); break; case 'I': snap(); mode = 'i'; s.x = 0; break; case 'o': snap(); s.L.splice(++s.y, 0, ''); s.x = 0; mode = 'i'; break; case 'O': snap(); s.L.splice(s.y, 0, ''); s.x = 0; mode = 'i'; break;
      case 'x': snap(); s.L[s.y] = s.L[s.y].slice(0, s.x) + s.L[s.y].slice(s.x + n); break; case 'D': snap(); s.L[s.y] = s.L[s.y].slice(0, s.x); break; case 'C': snap(); s.L[s.y] = s.L[s.y].slice(0, s.x); mode = 'i'; break; case 'J': if (s.y < s.L.length - 1) { snap(); s.L[s.y] += ' ' + s.L[s.y + 1].trimStart(); s.L.splice(s.y + 1, 1); } break; case 'p': if (reg.length) { snap(); s.L.splice(s.y + 1, 0, ...reg); s.y++; s.x = 0; } break; case 'P': if (reg.length) { snap(); s.L.splice(s.y, 0, ...reg); s.x = 0; } break;
      case 'u': { const u = undo.pop(); if (u) { redo.push({ L: [...s.L], x: s.x, y: s.y }); Object.assign(s, { L: u.L, x: u.x, y: u.y }); } else msg = 'Already at oldest change'; break; } case 'Ctrl+r': { const u = redo.pop(); if (u) { undo.push({ L: [...s.L], x: s.x, y: s.y }); Object.assign(s, u); } break; } case 'd': case 'y': case 'g': case 'c': case 'r': pend = k; if (had) cnt = String(n); break;
      case '/': { const q = await line('/'); if (q) { find = q; seek(1); } break; } case 'n': seek(1); break; case 'N': seek(-1); break; case 'Z': if (await scr.key() === 'Z') { if (dirty) store(c, name, s.L); return 0; } break;
      case ':': { const q = (await line(':'))?.trim(); if (!q) break; let m; if (/^\d+$/.test(q)) { s.y = q - 1; clampCur(s); break; } if ((m = /^(%?)s\/((?:[^/\\]|\\.)*)\/((?:[^/\\]|\\.)*)\/?(g?)/.exec(q))) { try { snap(); const r = new RegExp(m[2], m[4]); s.L = s.L.map((l, i) => m[1] || i === s.y ? l.replace(r, m[3]) : l); } catch { msg = 'E486: Bad pattern'; } break; } if (!(m = /^(w|q|wq|x|qa|wqa)(!?)(?:\s+(\S+))?$/.exec(q))) { msg = `E492: Not an editor command: ${q}`; break; } if (/w|x/.test(m[1])) { const t = m[3] || name; if (!t) { msg = 'E32: No file name'; break; } try { store(c, t, s.L); name = t; dirty = false; msg = `"${t}" ${s.L.length}L written`; } catch (e) { msg = `E212: Can't open file for writing: ${e.message}`; break; } } if (/q|x/.test(m[1])) { if (dirty && !m[2]) msg = 'E37: No write since last change (add ! to override)'; else return 0; } break; }
      case 'Ctrl+c': msg = 'Type  :q!  and press Enter to leave without saving'; break;
    }
  } } finally { scr.close(); }
}

export async function pager(c, text, title) {
  const scr = c.term.screen(); let top = 0, find = '', note = '';
  try { for (;;) {
    const W = scr.cols, h = scr.rows - 1, L = text.replace(/\n$/, '').split('\n').flatMap(l => { l = vis(l); if (plain(l).length <= W) return [l]; const o = []; for (let i = 0; i < l.length; i += W) o.push(l.slice(i, i + W)); return o; }), max = Math.max(0, L.length - h); top = Math.max(0, Math.min(max, top));
    const o = L.slice(top, top + h).map(l => find ? l.replaceAll(find, inv(find)) : l); while (o.length < h) o.push(dim('~')); o.push(inv(note || ` ${title}  ${top >= max ? '(END)' : `line ${top + 1}`}   q quits, / searches `)); note = ''; scr.draw(o); const k = await scr.key();
    if (['q', 'Q', 'Ctrl+c', 'Escape', 'Ctrl+['].includes(k)) return 0; if (['ArrowDown', 'j', 'Enter'].includes(k)) top++; else if (['ArrowUp', 'k'].includes(k)) top--; else if ([' ', 'PageDown', 'f'].includes(k)) top += h - 1; else if (['PageUp', 'b'].includes(k)) top -= h - 1; else if (['g', 'Home'].includes(k)) top = 0; else if (['G', 'End'].includes(k)) top = max;
    else if (k === '/' || k === 'n') { if (k === '/') { let v = ''; for (;;) { scr.draw([...o.slice(0, h), '/' + v + inv(' ')]); const x = await scr.key(); if (x === 'Enter') break; if (x === 'Escape' || x === 'Ctrl+c') { v = ''; break; } if (x === 'Backspace') v = v.slice(0, -1); else if ([...x].length === 1) v += x; } find = v; } if (find) { const i = L.findIndex((l, j) => j > (k === '/' ? top - 1 : top) && plain(l).includes(find)); if (i >= 0) top = i; else note = ' Pattern not found '; } }
  } } finally { scr.close(); }
}

export async function topView(c, fancy) {
  const scr = c.term.screen(); let sel = 0, by = 'cpu', note = '';
  try { for (;;) {
    const W = scr.cols, m = memInfo(), P = c.sys.procs.map(p => ({ ...p, now: Math.max(0, p.cpu * (.6 + Math.random() * .8)) })).sort((a, b) => by === 'cpu' ? b.cpu - a.cpu : b.mem - a.mem), up = Math.floor((Date.now() - boot) / 6e4), o = []; const tot = P.reduce((s, p) => s + p.now, 0); sel = Math.max(0, Math.min(P.length - 1, sel));
    if (fancy) { const bar = (l, f, t) => { const w = Math.min(44, W - 20), n = Math.round(w * f); return `\x1b[36m${l.padStart(4)}\x1b[0m[\x1b[32m${'|'.repeat(n)}\x1b[0m${' '.repeat(w - n)} ${t}]`; }; for (let i = 0; i < 4; i++) { const v = Math.min(1, tot / 100 * (.5 + Math.random())); o.push(bar(String(i), v, (v * 100).toFixed(1).padStart(5) + '%')); } o.push(bar('Mem', m.used / m.total, (m.used / 1048576).toFixed(2) + 'G')); } else o.push(`top - ${new Date().toTimeString().slice(0, 8)} up ${up} min,  1 user,  load average: 0.21, 0.18, 0.11`, `Tasks: ${P.length} total,   1 running`, `%Cpu(s): ${tot.toFixed(1)} us`, `MiB Mem : ${(m.total / 1024).toFixed(1)} total, ${(m.free / 1024).toFixed(1)} free, ${(m.used / 1024).toFixed(1)} used`);
    o.push('', inv(fit('    PID USER       %CPU  %MEM  COMMAND', W))); const h = scr.rows - o.length - 1, off = Math.max(0, sel - h + 1); P.slice(off, off + h).forEach((p, i) => { const l = fit(`${String(p.pid).padStart(7)} ${p.user.padEnd(9)} ${p.now.toFixed(1).padStart(5)} ${(p.mem / 78).toFixed(1).padStart(5)}  ${p.cmd}`, W); o.push(i + off === sel ? `\x1b[30;46m${l}\x1b[0m` : l); }); while (o.length < scr.rows - 1) o.push(''); o.push(note || dim('arrows select   k end process   P by CPU   M by memory   q quit')); note = ''; scr.draw(o);
    const k = await scr.key(1500); if (k === null) continue; if (k === 'q' || k === 'Ctrl+c' || k === 'F10') return 0; if (k === 'ArrowDown') sel++; if (k === 'ArrowUp') sel--; if (k === 'P') by = 'cpu'; if (k === 'M') by = 'mem'; if (k === 'k' || k === 'F9') note = c.sys.kill(P[sel].pid, c.user) || `Ended ${P[sel].cmd}`;
  } } finally { scr.close(); }
}
export async function matrix(c) { const scr = c.term.screen(), D = []; const ch = () => String.fromCharCode(33 + Math.random() * 93); try { for (;;) { const W = scr.cols, H = scr.rows; while (D.length < W) D.push({ y: -Math.random() * H * 2, v: .3 + Math.random() * .9, n: 5 + Math.random() * 14 }); const g = Array.from({ length: H }, () => Array(W).fill(' ')); for (let x = 0; x < W; x += 2) { const d = D[x]; d.y += d.v; if (d.y - d.n > H) d.y = -Math.random() * H; for (let i = 0; i < d.n; i++) { const y = Math.floor(d.y) - i; if (y >= 0 && y < H) g[y][x] = i ? `\x1b[${i > d.n / 2 ? '2;32' : '32'}m${ch()}\x1b[0m` : `\x1b[1;37m${ch()}\x1b[0m`; } } scr.draw(g.map(r => r.join(''))); const k = await scr.key(70); if (k) return 0; } } finally { scr.close(); } }
export async function train(c) { const A = ['   (  ) (   )  (          ', '  ____     ||  ___________', ' |    |____||_|  o   o   |', ' | [] |  mint |__________|', ' |____|_______|  |_______|', '  (O)-(O)-(O)  ~  (O) (O) '], scr = c.term.screen(); try { for (let x = scr.cols; x > -A[0].length; x -= 2) { const p = Math.max(0, (scr.rows >> 1) - 3); scr.draw([...Array(p).fill(''), ...A.map((l, i) => { const s = i === 5 && x % 4 ? l.replace(/O/g, 'o') : l; return x >= 0 ? ' '.repeat(x) + s.slice(0, scr.cols - x) : s.slice(-x); })]); await scr.key(45); } } finally { scr.close(); } }
