// System state shared by every terminal and app: packages, processes, command registry.
import { who } from './vfs.js';
import { commands, builtinsDoc } from './commands.js';

// kind: cli = adds a command, app = adds a menu entry. win = what it replaces.
export const catalog = {
  tree: { s: 'Show folders as a tree', cat: 'Terminal', size: 48, cmds: ['tree'] },
  htop: { s: 'Colourful process viewer', cat: 'Terminal', size: 152, cmds: ['htop'], win: 'Task Manager' },
  git: { s: 'Track changes to files and code', cat: 'Programming', size: 4806, cmds: ['git'] },
  vim: { s: 'Keyboard-driven text editor', cat: 'Terminal', size: 1880, cmds: ['vim', 'vi'] },
  neofetch: { s: 'System summary with a logo', cat: 'Terminal', size: 82, cmds: ['neofetch', 'fastfetch'] },
  cowsay: { s: 'A cow that says things', cat: 'Fun', size: 18, cmds: ['cowsay'] },
  fortune: { s: 'Print a short random saying', cat: 'Fun', size: 25, cmds: ['fortune'] },
  figlet: { s: 'Large letters made of text', cat: 'Fun', size: 130, cmds: ['figlet'] },
  lolcat: { s: 'Rainbow-colour any output', cat: 'Fun', size: 16, cmds: ['lolcat'] },
  cmatrix: { s: 'Falling characters in the terminal', cat: 'Fun', size: 17, cmds: ['cmatrix'] },
  sl: { s: 'A train for people who mistype ls', cat: 'Fun', size: 13, cmds: ['sl'] },
  vlc: { s: 'Plays nearly any video or audio file', cat: 'Sound & video', size: 48200, app: 'VLC media player', icon: 'video', win: 'VLC, Media Player' },
  gimp: { s: 'Photo editing and image work', cat: 'Graphics', size: 91000, app: 'GIMP', icon: 'draw', win: 'Photoshop' },
  krita: { s: 'Digital painting', cat: 'Graphics', size: 120400, app: 'Krita', icon: 'draw', win: 'Clip Studio, Photoshop' },
  inkscape: { s: 'Vector drawing', cat: 'Graphics', size: 104000, app: 'Inkscape', icon: 'draw', win: 'Illustrator' },
  steam: { s: 'Game store. Proton runs many Windows games', cat: 'Games', size: 4200, app: 'Steam', icon: 'game', win: 'Steam' },
  lutris: { s: 'Launcher for games from other stores', cat: 'Games', size: 7300, app: 'Lutris', icon: 'game', win: 'Epic, GOG launchers' },
  'obs-studio': { s: 'Screen recording and streaming', cat: 'Sound & video', size: 38100, app: 'OBS Studio', icon: 'video', win: 'OBS, Xbox Game Bar' },
  kdenlive: { s: 'Video editor', cat: 'Sound & video', size: 88600, app: 'Kdenlive', icon: 'video', win: 'Premiere, Clipchamp' },
  audacity: { s: 'Record and edit sound', cat: 'Sound & video', size: 21000, app: 'Audacity', icon: 'sound', win: 'Audacity' },
  bottles: { s: 'Runs some Windows programs using Wine', cat: 'Tools', size: 31200, app: 'Bottles', icon: 'package', win: 'Your .exe files' },
  keepassxc: { s: 'Offline password manager', cat: 'Tools', size: 14900, app: 'KeePassXC', icon: 'lock', win: 'KeePass, 1Password' },
};

export class System {
  constructor(fs, storage = null) {
    this.fs = fs; this.storage = storage; this.catalog = catalog; this.hooks = {}; this.listeners = new Set();
    this.use(storage);
  }
  // Load the package and firewall state of a disk, or defaults for the live session.
  use(storage) {
    this.storage = storage; let p = null; try { p = JSON.parse(storage?.getItem('sprig.pkgs')); } catch { /* use defaults */ }
    this.pkgs = new Set(p?.i || []); this.updates = p?.u ?? ['firefox', 'linux-firmware', 'libreoffice-core', 'cinnamon', 'openssl']; this.aptFresh = false; this.sudoAt = 0;
    this.fw = { on: false, in: 'deny', out: 'allow', rules: [], ...p?.f }; this.driver = p?.d || 'open'; this.booted = Date.now();
    this.pid = 2500;
    this.login();
    this.locate = { nav: null };
  }
  // The processes a fresh session starts with.
  login() {
    this.procs = [
      [1, 'root', 'systemd', 0.1, 13], [412, 'root', 'NetworkManager', 0.1, 19], [530, 'root', 'cupsd', 0, 9], [698, 'root', 'lightdm', 0, 8], [811, 'root', 'Xwayland', 1.4, 92],
      [1204, who.user, 'cinnamon-session', 0, 21], [1290, who.user, 'cinnamon', 2.6, 284], [1311, who.user, 'nemo-desktop', 0.2, 61], [1342, who.user, 'pipewire', 0.3, 14], [1377, who.user, 'mintUpdate', 0, 72], [1420, who.user, 'blueman-applet', 0, 44],
    ].map(([pid, user, cmd, cpu, mem]) => ({ pid, user, cmd, cpu, mem }));
  }
  nextPid() { return ++this.pid; }
  onChange(f) { this.listeners.add(f); return () => this.listeners.delete(f); }
  changed() { try { this.storage?.setItem('sprig.pkgs', JSON.stringify({ i: [...this.pkgs], u: this.updates, f: this.fw, d: this.driver })); } catch { /* storage blocked */ } for (const f of [...this.listeners]) f(); }
  owner(cmd) { return Object.keys(catalog).find(p => catalog[p].cmds?.includes(cmd)); }
  find(n) { if (!Object.hasOwn(commands, n)) return null; const o = this.owner(n); return o && !this.pkgs.has(o) ? null : commands[n]; }
  names() { return Object.keys(commands).filter(n => this.find(n)); }
  notFound(n) {
    const o = this.owner(n), w = WIN[n.toLowerCase()];
    if (o) return `Command '${n}' not found, but can be installed with:\nsudo apt install ${o}\n`;
    if (w) return `${n}: command not found\n\x1b[2m'${n}' is a Windows command. On Linux, try: \x1b[0m\x1b[32m${w}\x1b[0m\n`;
    return `${n}: command not found\n`;
  }
  spawn(cmd, extra = {}) { const p = { pid: this.nextPid(), user: who.user, cmd, cpu: 0.4 + Math.random() * 2, mem: 30 + Math.round(Math.random() * 90), ...extra }; this.procs.push(p); return p; }
  reap(pid) { const i = this.procs.findIndex(p => p.pid === pid); if (i >= 0) this.procs.splice(i, 1); }
  kill(pid, user) { // returns an error string, or null
    const p = this.procs.find(x => x.pid === pid);
    if (!p) return 'No such process';
    if (user !== 'root' && p.user !== user) return 'Operation not permitted';
    if (pid === 1) return 'Operation not permitted';
    this.reap(pid); p.close?.();
    if (p.cmd === 'cinnamon') { this.hooks.restart?.(); this.procs.push({ ...p }); }
    return null;
  }
  open(app, arg) { return this.hooks.open?.(app, arg); }
}
export const WIN = {
  ipconfig: 'ip addr', cls: 'clear', copy: 'cp', move: 'mv', del: 'rm', erase: 'rm', ren: 'mv', md: 'mkdir', rd: 'rmdir', type: 'cat', tasklist: 'ps aux', taskkill: 'kill or pkill', systeminfo: 'inxi -b',
  notepad: 'xed', explorer: 'nemo .', findstr: 'grep', tracert: 'traceroute', chkdsk: 'df -h', winget: 'apt', choco: 'apt', regedit: 'cinnamon-settings', control: 'cinnamon-settings', attrib: 'ls -l or chmod', xcopy: 'cp -r', robocopy: 'cp -r', cmd: 'bash', powershell: 'bash', ver: 'cat /etc/os-release', 'get-childitem': 'ls', 'get-process': 'ps aux',
};
export { builtinsDoc };
