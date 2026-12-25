// Terminal emulator: ANSI output, line editing, history, completion and full-screen programs.
import { h } from './wm.js';
import { Shell, Interrupt, Incomplete } from './shell.js';
import { translate, toWinPath, winNames, toLinuxPath } from './wincmd.js';
import { columns } from './commands.js';
const PAL = ['#2b3436', '#e5695b', '#7cc38a', '#e6b556', '#6fa8dc', '#c792c9', '#5fc4bd', '#e4e4da', '#75807f', '#ff8f80', '#9be0a6', '#ffd37a', '#93c4f0', '#e0b0e2', '#86e0d9', '#ffffff'];
const E = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
function paint(s, st) { // st persists across lines
  let o = ''; for (const p of s.split(/(\x1b\[[\d;?]*[a-zA-Z])/)) {
    const m = /^\x1b\[([\d;]*)m$/.exec(p); if (m) { const a = (m[1] || '0').split(';').map(Number); for (let i = 0; i < a.length; i++) { const c = a[i]; if (!c) for (const k in st) delete st[k]; else if (c === 1) st.b = 1; else if (c === 2) st.d = 1; else if (c === 7) st.i = 1; else if (c === 4) st.u = 1; else if (c >= 30 && c < 38) st.f = PAL[c - 30]; else if (c >= 90 && c < 98) st.f = PAL[c - 82]; else if (c >= 40 && c < 48) st.g = PAL[c - 40]; else if (c === 39) delete st.f; else if (c === 49) delete st.g; else if ((c === 38 || c === 48) && a[i + 1] === 2) { st[c === 38 ? 'f' : 'g'] = `rgb(${a[i + 2]},${a[i + 3]},${a[i + 4]})`; i += 4; } } continue; }
    if (!p || p[0] === '\x1b') continue; const f = st.i ? st.g || 'var(--tbg)' : st.f, g = st.i ? st.f || 'var(--tfg)' : st.g; const c = (f ? `color:${f};` : '') + (g ? `background:${g};` : '') + (st.b ? 'font-weight:700;' : '') + (st.d ? 'opacity:.68;' : '') + (st.u ? 'text-decoration:underline;' : ''); o += c ? `<span style="${c}">${E(p)}</span>` : E(p);
  } return o;
}
export class Terminal {
  constructor(desk, { cwd, onExit } = {}) {
    this.desk = desk; this.onExit = onExit; this.sh = new Shell(desk.sys, this); if (cwd && desk.fs.isDir(cwd)) this.sh.cwd = cwd; try { this.sh.history = JSON.parse(localStorage.getItem('sprig.hist')) || []; } catch { this.sh.history = []; }
    this.out = h('div', { class: 'tout' }); this.live = h('span'); this.edit = h('span', { class: 'tedit' }); this.row = h('div', { class: 'trow' }, this.live, this.edit); this.scr = h('div', { class: 'tscr', hidden: true });
    this.ta = h('textarea', { class: 'tin', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': 'Terminal input' }); this.probe = h('span', { class: 'tprobe' }, 'M'.repeat(50)); this.el = h('div', { class: 'term' }, this.out, this.row, this.scr, this.ta, this.probe);
    this.cur = ''; this.st = {}; this.buf = ''; this.pos = 0; this.hi = null; this.more = ''; this.mode = 'busy'; this.cont = '';
    this.ta.addEventListener('keydown', e => this.key(e)); this.ta.addEventListener('input', () => { const v = this.ta.value; this.ta.value = ''; if (v) this.text(v); }); this.ta.addEventListener('paste', e => { e.preventDefault(); this.paste(e.clipboardData.getData('text')); }); this.ta.addEventListener('focus', () => this.el.classList.add('focus')); this.ta.addEventListener('blur', () => this.el.classList.remove('focus'));
    this.el.addEventListener('mouseup', () => { if (!String(getSelection())) this.focus(); }); this.el.addEventListener('contextmenu', e => { e.preventDefault(); desk.menu(e.clientX, e.clientY, [['Copy', () => this.copy()], ['Paste', async () => this.paste(await navigator.clipboard.readText().catch(() => ''))], null, ['Clear', () => { this.clear(); }], ['New window', () => desk.open('terminal')]]); }); this.el.addEventListener('wheel', e => { if (this.kq) { e.preventDefault(); this.feed(e.deltaY > 0 ? 'ArrowDown' : 'ArrowUp'); } }, { passive: false });
    this.start();
  }
  async start() { await this.sh.init(); this.win = !this.desk.linux; this.write(this.win ? '\x1b[2mWindows mode. Type Windows commands and see what each one is called on Linux.\nPress F11 for full screen to use the real Linux commands. Type help for a list.\x1b[0m\n\n' : '\x1b[2mType help to get started, or man followed by any command.\x1b[0m\n\n'); this.ready(); }
  setMode(linux) { if (this.win === !linux) return; this.win = !linux; const s = linux ? '\x1b[32mLinux commands are on.\x1b[0m' : '\x1b[33mWindows commands are on.\x1b[0m Press F11 for Linux.'; if (this.mode === 'prompt') { this.live.innerHTML = ''; this.cur = ''; this.more = ''; this.write(s + '\n'); this.buf = ''; this.pos = 0; this.ready(); } }
  focus() { this.ta.focus({ preventScroll: true }); }
  get cols() { return Math.max(20, Math.floor((this.el.clientWidth - 24) / (this.probe.offsetWidth / 50 || 8))); } get rows() { return Math.max(6, Math.floor((this.el.clientHeight - 12) / (this.probe.offsetHeight || 18))); }
  clear() { this.out.innerHTML = ''; }
  write(s) {
    s = String(s); const c = s.lastIndexOf('\x1b[2J'); if (c >= 0) { this.clear(); this.cur = ''; s = s.slice(c + 4); } const L = (this.cur + s).split('\n'), end = L.pop(), f = document.createDocumentFragment(), fix = l => { const i = l.replace(/\r+$/, '').lastIndexOf('\r'); return (i >= 0 ? l.slice(i + 1) : l).replace(/\r|\x07|\x1b\[K/g, ''); };
    const keep = L.slice(-3000); for (const l of keep) { const d = document.createElement('div'); d.innerHTML = paint(fix(l), this.st) || '\u200b'; f.append(d); } if (keep.length) this.out.append(f); while (this.out.childElementCount > 3000) this.out.firstChild.remove(); this.cur = end; this.live.innerHTML = paint(/\r$/.test(end) ? '' : fix(end), { ...this.st }); this.bottom();
  }
  bottom() { this.el.scrollTop = this.el.scrollHeight; }
  prompt() { if (this.win) return toWinPath(this.sh.cwd) + '>'; if (this.more) return '> '; const r = this.sh.user === 'root'; return r ? `\x1b[1;31mroot@practice\x1b[0m:\x1b[1;34m${this.sh.short()}\x1b[0m# ` : `\x1b[1;32mmint@practice\x1b[0m:\x1b[1;34m${this.sh.short()}\x1b[0m$ `; }
  ready() { for (const j of this.sh.jobs.filter(x => x.notify)) { this.write(`[${j.id}]+  ${j.state.padEnd(22)} ${j.cmd}\n`); this.sh.jobs.splice(this.sh.jobs.indexOf(j), 1); } if (this.cur) this.write('\n'); this.mode = 'prompt'; this.write(this.prompt()); this.show(); }
  show() { if (this.mode === 'busy') { this.edit.innerHTML = ''; return; } if (this.search != null) { this.edit.textContent = ` (reverse search) '${this.search}': ${this.buf}`; return; } const b = this.silent ? '' : this.buf, p = this.silent ? 0 : this.pos; this.edit.innerHTML = `${E(b.slice(0, p))}<b class="caret">${E(b[p] === '\n' ? ' \n' : b[p] || ' ')}</b>${E(b.slice(p + 1))}`; this.bottom(); }
  text(t) { if (this.kq) { this.feed(t.length > 1 ? 'Paste:' + t : t === '\n' ? 'Enter' : t); return; } if (this.mode === 'busy') return; if (this.search != null) { this.search += t; this.find(); return; } this.buf = this.buf.slice(0, this.pos) + t + this.buf.slice(this.pos); this.pos += t.length; this.show(); }
  async paste(t) { t = t.replace(/\r/g, ''); if (!t) return; if (this.kq) return this.feed('Paste:' + t); if (this.mode === 'busy') return; const n = t.replace(/\n+$/, ''); this.text(n); if (t !== n && !n.includes('\n')) this.enter(); }
  copy() { const s = String(getSelection()); if (s) navigator.clipboard?.writeText(s).catch(() => {}); this.focus(); }
  key(e) {
    if (e.isComposing) return; const k = e.key, C = e.ctrlKey || (e.metaKey && !this.desk.linux), eat = () => { e.preventDefault(); e.stopPropagation(); };
    if (C && e.shiftKey && /^[cv]$/i.test(k)) { if (/c/i.test(k)) { eat(); this.copy(); } else if (this.desk.linux) { eat(); navigator.clipboard?.readText().then(t => this.paste(t)).catch(() => {}); } return; } if (C && !e.shiftKey && k === 'v' && !this.kq) return; if (C && k === 'c' && String(getSelection()) && !this.kq && this.win) { eat(); this.copy(); getSelection().removeAllRanges(); return; }
    if (['Control', 'Shift', 'Alt', 'Meta', 'CapsLock'].includes(k)) return;
    if (this.kq) { if (e.altKey || (e.metaKey && !C)) return; if (C) { eat(); this.feed('Ctrl+' + k.toLowerCase()); } else if (k.length > 1 && k !== 'Unidentified' && k !== 'Process') { if (k === 'F11' && !this.desk.linux) return; eat(); this.feed(k); } else if (k.length === 1) { eat(); this.feed(k); } return; }
    if (C && k === 'c') { eat(); if (this.mode === 'busy' || this.reader) { this.write('^C\n'); this.sh.interrupt(); } else { this.live.innerHTML += E(this.buf); this.cur += this.buf + '^C'; this.buf = ''; this.pos = 0; this.more = ''; this.hi = null; this.search = null; this.ready(); } return; } if (this.mode === 'busy') { if (k.length === 1 && !C) eat(); return; }
    if (this.search != null) { if (k === 'Backspace') { eat(); this.search = this.search.slice(0, -1); this.find(); return; } if (C && k === 'r') { eat(); this.find(true); return; } if (k.length === 1 && !C) return; this.search = null; this.pos = this.buf.length; if (k !== 'Enter') { eat(); this.show(); return; } }
    const H = this.sh.history, go = p => { eat(); this.pos = Math.max(0, Math.min(this.buf.length, p)); this.show(); }, set = (b, p = b.length) => { eat(); this.buf = b; this.pos = p; this.show(); }, B = this.buf, P = this.pos, wl = () => /\S*\s*$/.exec(B.slice(0, P)).index, wr = () => P + /^\s*\S*/.exec(B.slice(P))[0].length;
    if (C) switch (k) { case 'a': return go(0); case 'e': return go(B.length); case 'u': return set(B.slice(P), 0); case 'k': return set(B.slice(0, P)); case 'w': return set(B.slice(0, wl()) + B.slice(P), wl()); case 'l': eat(); this.clear(); return; case 'd': eat(); if (this.reader) { if (!B) this.finish(null); } else if (!B) this.exit(); return; case 'r': if (this.win || this.reader) return; eat(); this.search = ''; this.show(); return; case 'ArrowLeft': return go(wl()); case 'ArrowRight': return go(wr()); default: return; }
    if (e.altKey || e.metaKey) return;
    switch (k) {
      case 'Enter': eat(); this.enter(); return; case 'Backspace': if (P) set(B.slice(0, P - 1) + B.slice(P), P - 1); else eat(); return; case 'Delete': return set(B.slice(0, P) + B.slice(P + 1), P); case 'ArrowLeft': return go(P - 1); case 'ArrowRight': return go(P + 1); case 'Home': return go(0); case 'End': return go(B.length);
      case 'ArrowUp': if (this.reader) return eat(); if (this.hi == null) { this.hi = H.length; this.draft = B; } if (this.hi > 0) set(H[--this.hi]); else eat(); return; case 'ArrowDown': if (this.reader || this.hi == null) return eat(); if (++this.hi >= H.length) { this.hi = null; set(this.draft); } else set(H[this.hi]); return;
      case 'PageUp': eat(); this.el.scrollTop -= this.el.clientHeight - 40; return; case 'PageDown': eat(); this.el.scrollTop += this.el.clientHeight - 40; return; case 'Tab': eat(); if (!this.reader) this.tab(); return; case 'Escape': if (!this.desk.linux) set(''); return;
      default: if (k.length === 1) { eat(); this.text(k); }
    }
  }
  tab() { let r; const L = this.buf.slice(0, this.pos), R = this.buf.slice(this.pos); if (this.win) { const m = /[^\s"]*$/.exec(L)[0], first = m === L; if (first) { const f = winNames.filter(n => n.startsWith(m.toLowerCase())); r = f.length === 1 ? { line: f[0] + ' ', options: [] } : { line: L, options: f }; } else { const q = this.sh.complete('ls ' + toLinuxPath(m)); r = { line: L.slice(0, L.length - m.length) + q.line.slice(3).replace(/\\(.)/g, '$1').replace(/\//g, '\\'), options: q.options }; } } else r = this.sh.complete(L); if (r.options.length && this.lastTab === this.buf) { const p = this.cur; this.write(this.buf + '\n' + columns(r.options.slice(0, 200), this.cols)); this.cur = ''; this.write(p); } this.lastTab = this.buf; this.buf = r.line + R; this.pos = r.line.length; this.show(); }
  find(next) { const H = this.sh.history; let i = next ? (this.si ?? H.length) - 1 : H.length - 1; for (; i >= 0; i--) if (this.search && H[i].includes(this.search)) break; if (i >= 0) { this.si = i; this.buf = H[i]; } this.show(); }
  finish(v) { const r = this.reader, quiet = this.silent; this.reader = null; this.silent = false; this.write((quiet ? '' : this.buf) + (v === null ? '' : '\n')); this.buf = ''; this.pos = 0; this.mode = 'busy'; this.show(); r(v); }
  enter() { if (this.reader) return this.finish(this.buf); const l = this.buf; this.buf = ''; this.pos = 0; this.hi = null; this.search = null; this.mode = 'busy'; this.show(); const c = this.cur + l; this.cur = ''; this.write(c + '\n'); this.exec(l); }
  async exec(l) {
    this.focus(); const S = this.sh;
    if (!this.win && !this.more && /(^|\s|sudo )!(!|-?\d+|[a-z]\w*)/.test(l)) { let miss = false; const x = l.replace(/(^|\s)!(!|-?\d+|[a-z]\w*)/g, (m, s, k) => { const H = S.history, v = k === '!' ? H.at(-1) : /^\d+$/.test(k) ? H[k - 1] : /^-/.test(k) ? H.at(+k) : [...H].reverse().find(y => y.startsWith(k)); if (!v) { miss = k; return m; } return s + v; }); if (miss) { this.write(`bash: !${miss}: event not found\n`); return this.ready(); } if (x !== l) { l = x; this.write(l + '\n'); } }
    if (l.trim() && l[0] !== ' ' && S.history.at(-1) !== l) { S.history.push(l); if (S.history.length > 500) S.history.shift(); this.saveHistory(); }
    if (this.win) { if (l.trim()) await this.runWin(l); return this.closed || this.ready(); }
    const src = this.more ? this.more + '\n' + l : l;
    try { if (src.trim()) { await S.run(src); this.desk.event('cmd', src.trim()); } this.more = ''; } catch (e) { if (e instanceof Incomplete) this.more = src; else { this.more = ''; if (!(e instanceof Interrupt)) { this.write(`bash: ${e.message}\n`); console.error(e); } } }
    if (!this.closed) this.ready();
  }
  async runWin(l) {
    const r = translate(l); if (r.exit) return this.exit(true); if (r.text) return this.write(r.text); if (r.unknown) { const n = r.unknown; this.write(`'${n}' is not recognized as an internal or external command,\noperable program or batch file.\n`); if (this.sh.sys.find(n) || this.sh.sys.owner(n)) this.write(`\x1b[33m${n} is a Linux command. Press F11 for full screen, then try it again.\x1b[0m\n`); return; } if (!r.linux) return;
    if (r.linux !== l.trim()) this.write(`\x1b[32mOn Linux:\x1b[0m \x1b[1m${r.linux}\x1b[0m\n`); try { await this.sh.run(r.linux); this.desk.event('wincmd', r.linux); } catch (e) { if (!(e instanceof Interrupt)) this.write(`${e.message}\n`); }
  }
  saveHistory() { try { localStorage.setItem('sprig.hist', JSON.stringify(this.sh.history.slice(-300))); } catch { /* storage blocked */ } }
  exit(force) { if (this.sh.rootStack && !force) { this.sh.rootStack--; this.sh.user = 'mint'; if (!this.sh.fs.can(this.sh.fs.get(this.sh.cwd) || { m: 0 }, 'mint', 1)) this.sh.cwd = '/home/mint'; if (this.mode === 'prompt') { this.write('exit\n'); this.ready(); } return; } this.closed = true; this.onExit?.(); }
  dispose() { this.closed = true; this.sh.interrupt(); this.sh.jobs.forEach(j => j.sh.interrupt()); this.kq?.(null); }
  readLine({ prompt = '', silent = false } = {}) { this.sh.check(); if (prompt) this.write(prompt); this.silent = silent; this.buf = ''; this.pos = 0; this.mode = 'read'; return new Promise((ok, no) => { const hk = () => { this.reader = null; this.silent = false; this.buf = ''; this.pos = 0; this.mode = 'busy'; this.show(); no(new Interrupt()); }; this.sh.ctl.hooks.add(hk); this.reader = v => { this.sh.ctl.hooks.delete(hk); ok(v); }; this.show(); }); }
  feed(k) { const q = this.kq; if (q === true) this.pending.push(k); else q?.(k); }
  // Full-screen drawing surface for nano, vim, top and friends.
  screen() { const T = this; this.scr.hidden = false; this.out.hidden = this.row.hidden = true; this.kq = true; this.pending = []; return { get rows() { return T.rows; }, get cols() { return T.cols; }, draw(L) { T.scr.innerHTML = L.map(l => `<div>${paint(l, {}) || '\u200b'}</div>`).join(''); }, key(ms) { if (T.closed) return Promise.reject(new Interrupt()); if (T.pending.length) return Promise.resolve(T.pending.shift()); return new Promise((ok, no) => { let t; T.kq = k => { clearTimeout(t); T.kq = true; T.closed ? no(new Interrupt()) : ok(k); }; if (ms) t = setTimeout(() => { T.kq = true; ok(null); }, ms); }); }, close() { T.kq = null; T.scr.hidden = true; T.out.hidden = T.row.hidden = false; T.bottom(); } }; }
}
