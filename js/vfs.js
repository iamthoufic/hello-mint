// In-memory Unix filesystem with permissions, symlinks and localStorage persistence.
export let HOME = '/home/mint';
// Who is logged in, and on what machine. Changed by setWho when a session starts.
export const who = { user: 'mint', full: 'Mint User', host: 'practice', live: false, tz: null, session: 'x11', parts: [{ n: 'sda1', size: 0.5, fs: 'vfat', mount: '/boot/efi' }, { n: 'sda2', size: 109.3, fs: 'ext4', mount: '/' }] };
export function setWho(o) { Object.assign(who, o); HOME = '/home/' + who.user; }
export const rootPart = () => who.parts.find(p => p.mount === '/') || who.parts.at(-1);
// A Date whose local getters read as the chosen time zone.
export const zoned = (d = new Date()) => { if (!who.tz) return d; try { return new Date(d.toLocaleString('en-US', { timeZone: who.tz })); } catch { return d; } };
const KEY = 'sprig.fs.v1';

export class FsError extends Error {}
const now = () => Date.now();
const dir = (o = 'root', m = 0o755) => ({ t: 'd', c: {}, m, o, mt: now() });
const file = (d = '', o = 'root', m = 0o644) => ({ t: 'f', d, m, o, mt: now() });

export function normalize(p) {
  const out = [];
  for (const s of p.split('/')) {
    if (!s || s === '.') continue;
    if (s === '..') out.pop(); else out.push(s);
  }
  return '/' + out.join('/');
}
export const basename = p => normalize(p).split('/').pop() || '/';
export const dirname = p => { const s = normalize(p).split('/'); s.pop(); return s.join('/') || '/'; };
export const join = (a, b) => normalize(b.startsWith('/') ? b : a + '/' + b);

export class VFS {
  constructor(storage = null) {
    this.storage = storage;
    this.listeners = new Set();
    this.umask = 0o022;
    let saved = null;
    try { saved = storage && JSON.parse(storage.getItem(KEY)); } catch { /* corrupt or blocked storage: start fresh */ }
    this.root = saved && saved.t === 'd' ? saved : seed();
  }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  changed() {
    if (this._q) return;
    this._q = setTimeout(() => {
      this._q = null;
      this.save();
      for (const f of [...this.listeners]) f();
    }, 40);
  }
  save() {
    if (!this.storage) return true;
    try { this.storage.setItem(KEY, JSON.stringify(this.root)); this.full = false; return true; }
    catch { this.full = true; return false; }
  }
  // Switch disks: null is the live session, which forgets everything.
  use(storage) { clearTimeout(this._q); this._q = null; this.storage = storage; let v = null; try { v = storage && JSON.parse(storage.getItem(KEY)); } catch { /* start fresh */ } this.root = v?.t === 'd' ? v : seed(); this.full = false; }
  reset() { this.root = seed(); this.changed(); }
  snapshot() { return JSON.stringify(this.root); }
  restore(s) { this.root = JSON.parse(s); this.changed(); }

  can(node, user, bit) { // bit: 4 read, 2 write, 1 exec
    if (user === 'root') return true;
    return !!((node.o === user ? node.m >> 6 : node.m) & bit);
  }
  // Resolve a path. follow=false leaves a final symlink unresolved.
  resolve(path, { follow = true, user = 'root' } = {}, depth = 0) {
    if (depth > 20) throw new FsError('Too many levels of symbolic links');
    const parts = normalize(path).split('/').filter(Boolean);
    let node = this.root, cur = '';
    for (let i = 0; i < parts.length; i++) {
      if (node.t !== 'd') throw new FsError('Not a directory');
      if (!this.can(node, user, 1)) throw new FsError('Permission denied');
      const next = Object.hasOwn(node.c, parts[i]) ? node.c[parts[i]] : null;
      if (!next) throw new FsError('No such file or directory');
      if (next.t === 'l' && (follow || i < parts.length - 1)) {
        const target = join(cur || '/', next.to);
        return this.resolve([target, ...parts.slice(i + 1)].join('/'), { follow, user }, depth + 1);
      }
      cur += '/' + parts[i];
      node = next;
    }
    return { node, path: cur || '/' };
  }
  get(path, o) { try { return this.resolve(path, o).node; } catch { return null; } }
  exists(p) { return !!this.get(p); }
  isDir(p) { return this.get(p)?.t === 'd'; }
  isFile(p) { return this.get(p)?.t === 'f'; }
  read(path, user = who.user) {
    const { node } = this.resolve(path, { user });
    if (node.t === 'd') throw new FsError('Is a directory');
    if (!this.can(node, user, 4)) throw new FsError('Permission denied');
    return node.gen ? generated(node.gen) : node.d;
  }
  parent(path, user) {
    if (normalize(path) === '/') throw new FsError('Operation not permitted');
    const { node } = this.resolve(dirname(path), { user });
    if (node.t !== 'd') throw new FsError('Not a directory');
    return node;
  }
  write(path, data, user = who.user, { append = false, mode } = {}) {
    let node = null, real = path;
    try { ({ node, path: real } = this.resolve(path, { user })); }
    catch (e) { if (e.message !== 'No such file or directory') throw e; }
    if (node) {
      if (node.t === 'd') throw new FsError('Is a directory');
      if (node.dev) return;
      if (!this.can(node, user, 2)) throw new FsError('Permission denied');
      node.d = append ? node.d + data : data;
      node.mt = now();
      if (mode != null) node.m = mode;
    } else {
      const p = this.parent(real, user);
      if (!this.can(p, user, 2)) throw new FsError('Permission denied');
      p.c[basename(real)] = file(data, user, mode ?? (0o666 & ~this.umask));
      p.mt = now();
    }
    this.changed();
  }
  mkdir(path, user = who.user, parents = false) {
    if (this.get(path)) {
      if (parents && this.isDir(path)) return;
      throw new FsError('File exists');
    }
    if (parents && !this.exists(dirname(path))) this.mkdir(dirname(path), user, true);
    const p = this.parent(path, user);
    if (!this.can(p, user, 2)) throw new FsError('Permission denied');
    p.c[basename(path)] = dir(user, 0o777 & ~this.umask);
    p.mt = now();
    this.changed();
  }
  symlink(target, path, user = who.user) {
    const p = this.parent(path, user);
    if (Object.hasOwn(p.c, basename(path))) throw new FsError('File exists');
    if (!this.can(p, user, 2)) throw new FsError('Permission denied');
    p.c[basename(path)] = { t: 'l', to: target, m: 0o777, o: user, mt: now() };
    this.changed();
  }
  remove(path, user = who.user) {
    const p = this.parent(path, user);
    if (!Object.hasOwn(p.c, basename(path))) throw new FsError('No such file or directory');
    if (!this.can(p, user, 2)) throw new FsError('Permission denied');
    if ((p.m & 0o1000) && user !== 'root' && p.c[basename(path)].o !== user) throw new FsError('Operation not permitted');
    delete p.c[basename(path)];
    p.mt = now();
    this.changed();
  }
  copy(from, to, user = who.user, preserve = false) {
    const src = this.resolve(from, { user }).node;
    if (!this.can(src, user, 4)) throw new FsError('Permission denied');
    if (normalize(to) === normalize(from)) throw new FsError('are the same file');
    if (src.t === 'd' && (normalize(to) + '/').startsWith(normalize(from) + '/')) throw new FsError('cannot copy a directory into itself');
    const p = this.parent(to, user);
    if (!this.can(p, user, 2)) throw new FsError('Permission denied');
    const clone = JSON.parse(JSON.stringify(src));
    const own = n => { if (!preserve) { n.o = user; n.mt = now(); } if (n.gen) { n.d = generated(n.gen); delete n.gen; } if (n.c) Object.values(n.c).forEach(own); };
    own(clone);
    const old = p.c[basename(to)];
    if (old?.t === 'd' && clone.t === 'd') merge(old, clone); else p.c[basename(to)] = clone;
    this.changed();
  }
  move(from, to, user = who.user) {
    const a = this.parent(from, user), n = basename(from);
    if (!Object.hasOwn(a.c, n)) throw new FsError('No such file or directory');
    if (normalize(from) === normalize(to)) throw new FsError('are the same file');
    if ((normalize(to) + '/').startsWith(normalize(from) + '/')) throw new FsError('cannot move a directory into itself');
    const b = this.parent(to, user);
    if (!this.can(a, user, 2) || !this.can(b, user, 2)) throw new FsError('Permission denied');
    const node = a.c[n];
    delete a.c[n];
    b.c[basename(to)] = node;
    this.changed();
  }
  list(path, user = who.user) {
    const { node } = this.resolve(path, { user });
    if (node.t !== 'd') throw new FsError('Not a directory');
    if (!this.can(node, user, 4)) throw new FsError('Permission denied');
    return Object.keys(node.c).sort((a, b) => a.replace(/^\./, '').localeCompare(b.replace(/^\./, '')));
  }
  size(node) {
    if (node.t === 'f') return new TextEncoder().encode(node.gen ? generated(node.gen) : node.d).length;
    if (node.t === 'l') return node.to.length;
    return 4096;
  }
  du(node) { return this.size(node) + (node.c ? Object.values(node.c).reduce((s, n) => s + this.du(n), 0) : 0); }
}
function merge(a, b) {
  for (const [k, v] of Object.entries(b.c)) {
    if (a.c[k]?.t === 'd' && v.t === 'd') merge(a.c[k], v); else a.c[k] = v;
  }
}

export const boot = now() - 60_000;
export function memInfo() {
  const total = 8010240, used = 1890000 + Math.round(120000 * Math.sin(now() / 9000));
  return { total, used, cache: 2710000, free: total - used - 2710000, swap: 2097148 };
}
function generated(k) {
  const m = memInfo(), up = (now() - boot) / 1000;
  return {
    uptime: () => `${up.toFixed(2)} ${(up * 3.6).toFixed(2)}\n`,
    meminfo: () => `MemTotal:        ${m.total} kB\nMemFree:         ${m.free} kB\nMemAvailable:    ${m.free + m.cache} kB\nCached:          ${m.cache} kB\nSwapTotal:       ${m.swap} kB\nSwapFree:        ${m.swap} kB\n`,
    loadavg: () => `0.21 0.18 0.11 1/612 ${2000 + Math.round(up)}\n`,
    random: () => Array.from({ length: 64 }, () => String.fromCharCode(33 + Math.random() * 90)).join(''),
  }[k]();
}

export const newDisk = w => JSON.stringify(seed(w));
function seed(w = who) {
  const U = w.user, dev = (w.parts.find(p => p.mount === '/') || { n: 'sda2' }).n;
  const root = dir();
  const mk = (p, n) => {
    const s = p.split('/').filter(Boolean), last = s.pop();
    let c = root;
    for (const x of s) c = c.c[x] ??= dir(c.o);
    c.c[last] = n;
    return n;
  };
  for (const d of 'bin boot dev etc home media mnt opt proc root run sbin srv sys tmp usr/bin usr/sbin usr/lib usr/local/bin usr/share/doc usr/share/backgrounds var/log var/lib var/cache/apt'.split(' ')) mk(d, dir());
  root.c.tmp.m = 0o1777;
  root.c.root.m = 0o700;
  root.c.bin = { t: 'l', to: 'usr/bin', m: 0o777, o: 'root', mt: now() };
  root.c.sbin = { t: 'l', to: 'usr/sbin', m: 0o777, o: 'root', mt: now() };
  mk('home/' + U, dir(U, 0o750));
  const h = (p, d, m) => mk(`home/${U}/` + p, file(d, U, m));
  for (const d of 'Desktop Documents Downloads Music Pictures Public Templates Videos .config .local/share/Trash'.split(' ')) mk(`home/${U}/` + d, dir(U));
  h('Documents/welcome.txt', `Hello, and welcome.

This is your Home folder. On Windows it would be C:\\Users\\you.
Everything you make here is saved in this browser, so it is still
here the next time you visit.

Three things to try:
  1. Press Ctrl+Alt+T in full screen to open a terminal.
  2. Type  ls  and press Enter.
  3. Open "Coming from Windows" on the desktop for the full guide.
`);
  h('Documents/shopping.csv', 'item,qty,price\ncoffee,2,6.50\nbread,1,3.20\napples,6,0.45\nrice,3,2.10\ntea,1,4.75\n');
  h('Documents/todo.md', '# Before I switch\n\n- [ ] Back up my files to an external drive\n- [ ] List the Windows programs I really use\n- [ ] Save my browser bookmarks and passwords\n- [ ] Write down my BitLocker recovery key\n- [ ] Try Mint from a USB stick first\n');
  h('Downloads/notes.log', '2026-01-04 INFO  backup started\n2026-01-04 WARN  drive is 91% full\n2026-01-04 INFO  backup finished\n2026-01-05 ERROR could not find printer\n2026-01-05 INFO  printer added\n');
  h('Documents/hello.sh', '#!/bin/bash\n# Run me with:  bash hello.sh   or   ./hello.sh\nname=${1:-friend}\necho "Hello, $name!"\nfor i in 1 2 3; do\n  echo "  line $i of a real script"\ndone\n', 0o755);
  h('.bashrc', '# ~/.bashrc: runs every time a terminal opens\nalias ll=\'ls -alF\'\nalias la=\'ls -A\'\nalias l=\'ls -CF\'\n');
  h('.profile', '# ~/.profile\nexport PATH="$HOME/bin:$PATH"\n');
  mk('etc/os-release', file('NAME="Practice Desktop"\nVERSION="1.0"\nID=practice\nID_LIKE="linuxmint ubuntu debian"\nPRETTY_NAME="Practice Desktop 1.0 for Linux Mint"\nHOME_URL="https://linuxmint.com/"\n'));
  mk('etc/hostname', file(w.host + '\n'));
  mk('etc/hosts', file('127.0.0.1\tlocalhost\n127.0.1.1\t' + w.host + '\n'));
  mk('etc/fstab', file('# <file system> <mount point> <type> <options> <dump> <pass>\n/dev/' + dev + '  /          ext4  errors=remount-ro  0 1\n/dev/sda1  /boot/efi  vfat  umask=0077         0 1\n' + (w.swap ? '/swapfile  none       swap  sw                 0 0\n' : '')));
  mk('etc/passwd', file('root:x:0:0:root:/root:/bin/bash\ndaemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin\nwww-data:x:33:33:www-data:/var/www:/usr/sbin/nologin\n' + `${U}:x:1000:1000:${(w.full || U).replace(/[:\n]/g, ' ')}:/home/${U}:/bin/bash\n`));
  mk('etc/group', file('root:x:0:\nadm:x:4:' + U + '\nsudo:x:27:' + U + '\n' + U + ':x:1000:\n'));
  mk('etc/shadow', file('root:*:20000:0:99999:7:::\n' + U + ':*:20000:0:99999:7:::\n', 'root', 0o640));
  mk('etc/resolv.conf', file('nameserver 127.0.0.53\n'));
  mk('etc/apt/sources.list.d/official-package-repositories.list', file('# Practice copy. A real Mint install lists its mirrors here.\n'));
  mk('var/log/syslog', file('systemd[1]: Started Network Manager.\nsystemd[1]: Reached target Graphical Interface.\nkernel: practice kernel ready\n'));
  mk('proc/cpuinfo', file('processor\t: 0\nmodel name\t: Browser Virtual CPU\ncpu cores\t: 4\n'));
  mk('proc/version', file('Linux version 7.0.0-practice (browser)\n'));
  for (const g of ['uptime', 'meminfo', 'loadavg']) mk('proc/' + g, { ...file(''), gen: g, m: 0o444 });
  for (const g of ['null', 'zero', 'tty', 'sda', ...w.parts.map(p => p.n)]) mk('dev/' + g, { ...file('', 'root', g.startsWith('s') ? 0o660 : 0o666), dev: 1 });
  mk('dev/urandom', { ...file('', 'root', 0o666), dev: 1, gen: 'random' });
  return root;
}
