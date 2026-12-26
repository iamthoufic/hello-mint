// Windows mode: accepts Command Prompt and PowerShell commands, runs the Linux equivalent and names it.
import { HOME, who } from './vfs.js';
const q = s => /^[\w@%+=:,./~*?-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`;
export const toWinPath = p => p === HOME || p.startsWith(HOME + '/') ? 'C:\\Users\\' + who.user + p.slice(HOME.length).replace(/\//g, '\\') : 'C:' + (p === '/' ? '\\' : p.replace(/\//g, '\\'));
export const toLinuxPath = p => { let s = p.replace(/%userprofile%/gi, HOME).replace(/\$env:userprofile/gi, HOME).replace(/\\/g, '/'); s = s.replace(/^c:\/users\/([^/]+)(?=\/|$)/i, (m, u) => [who.user, 'you'].includes(u.toLowerCase()) ? HOME : m).replace(/^c:\/users(?=\/|$)/i, '/home').replace(/^c:\/?/i, '/'); return s; };
export function split(line) { return (line.match(/"[^"]*"|'[^']*'|[^\s"']+(?:"[^"]*")?/g) || []).map(x => x.replace(/["']/g, '')); }
const A = {
  dir: (a, f) => `ls -${f.b ? '1' : 'l'}${f.a ? 'a' : ''}${f.s ? 'R' : ''} ${a}`, cd: a => a ? `cd ${a}` : 'pwd', cls: () => 'clear', copy: a => `cp ${a}`, xcopy: a => `cp -r ${a}`, robocopy: a => `cp -r ${a}`, move: a => `mv ${a}`, del: (a, f) => `rm ${f.s ? '-r ' : ''}${a}`, ren: a => `mv ${a}`, md: a => `mkdir -p ${a}`, rd: (a, f) => f.s ? `rm -r ${a}` : `rmdir ${a}`, type: a => `cat ${a}`, more: a => `less ${a}`,
  ipconfig: () => 'ip addr', ping: (a, f, r) => { const i = r.findIndex(x => /^[-/]n$/i.test(x)); return `ping -c ${i >= 0 ? +r[i + 1] || 4 : 4} ${r.filter((x, k) => !/^[-/]/.test(x) && !(i >= 0 && k === i + 1))[0] || ''}`; }, tracert: a => `traceroute ${a}`, nslookup: a => `nslookup ${a}`, netstat: () => 'ss', tasklist: () => 'ps aux', systeminfo: () => 'inxi -b', ver: () => 'cat /etc/os-release', whoami: () => 'whoami', hostname: () => 'hostname', tree: () => 'find . -type d', set: () => 'env', date: () => 'date +%x', time: () => 'date +%X', chkdsk: () => 'df -h', vol: () => 'lsblk', where: a => `which ${a}`, fc: a => `diff ${a}`,
  taskkill: (a, f, r) => { const v = k => r[r.findIndex(x => x.toLowerCase() === k) + 1]; return r.some(x => /^\/pid$/i.test(x)) ? `kill ${v('/pid')}` : `pkill ${(v('/im') || '').replace(/\.exe$/i, '')}`; }, findstr: (a, f, r) => { const p = r.filter(x => x[0] !== '/'); return `grep ${f.i ? '-i ' : ''}${f.s ? '-r ' : ''}${q(p[0] || '')} ${p.slice(1).map(x => q(toLinuxPath(x))).join(' ')}`; }, attrib: a => `ls -l ${a}`, icacls: a => `ls -l ${a}`, mklink: (a, f, r) => { const p = r.filter(x => x[0] !== '/').map(x => q(toLinuxPath(x))); return `ln -s ${p[1] || ''} ${p[0] || ''}`; },
  notepad: a => `xed ${a}`, explorer: a => `nemo ${a || '.'}`, calc: () => 'gnome-calculator', mspaint: () => 'drawing', taskmgr: () => 'gnome-system-monitor', control: () => 'cinnamon-settings', start: a => /^https?:/.test(a) ? `firefox ${a}` : `xdg-open ${a || '.'}`, cmd: () => 'gnome-terminal', powershell: () => 'gnome-terminal', shutdown: (a, f) => f.r ? 'reboot' : 'poweroff',
  winget: (a, f, r) => { const [s, ...p] = r.filter(x => x[0] !== '-'); return ({ install: `sudo apt install ${p.join(' ')}`, search: `apt search ${p.join(' ')}`, upgrade: 'sudo apt upgrade', uninstall: `sudo apt remove ${p.join(' ')}`, list: 'apt list --installed' })[s] || 'apt'; }, sfc: () => 'sudo dmesg',
};
const same = { chdir: 'cd', erase: 'del', rename: 'ren', mkdir: 'md', rmdir: 'rd', path: 'set', cat: 'type', gc: 'type', ls: 'dir', 'get-childitem': 'dir', gci: 'dir', 'set-location': 'cd', sl: 'cd', 'copy-item': 'copy', 'move-item': 'move', 'remove-item': 'del', 'get-content': 'type', 'get-process': 'tasklist', 'clear-host': 'cls', 'select-string': 'findstr', 'get-location': 'cd', 'new-item': 'newitem' };
const PS_ONLY = new Set(['cat', 'ls', 'sl']);
export const winNames = [...new Set([...Object.keys(A), ...Object.keys(same).filter(k => !PS_ONLY.has(k)), 'echo', 'help', 'exit'])].sort();
// Returns {linux}, {text}, {exit} or {unknown: name}
export function translate(line) {
  const m = /^(.*?)(\s*>>?\s*[^>|]+)?$/.exec(line.trim()), redir = m[2] ? m[2].match(/>>?/)[0] + ' ' + q(toLinuxPath(m[2].replace(/>>?/, '').trim().replace(/"/g, ''))) : '';
  const w = split(m[1]); if (!w.length) return {}; let n = w[0].toLowerCase().replace(/\.exe$/, ''), r = w.slice(1);
  const g = /^(cd|dir|md|rd)([\\/.].*)$/.exec(n); if (g) { n = g[1]; r.unshift(w[0].slice(n.length)); }
  if (n === 'exit') return { exit: true }; if (n === 'help' || n === '/?') return { text: `Windows commands you can type here:\n\n  ${winNames.join('  ').replace(/(.{1,70})(\s\s|$)/g, '$1\n  ').trimEnd()}\n\nEach one runs its Linux equivalent and shows you what that is.\nGo full screen to use Linux commands directly.\n` };
  if (n === 'echo') return { linux: `echo ${m[1].trim().slice(4).trim() ? q(m[1].trim().slice(5)) : ''} ${redir}`.trim() };
  if (Object.hasOwn(same, n) && !PS_ONLY.has(n)) n = same[n]; if (n === 'newitem') return { linux: `touch ${r.filter(x => x[0] !== '-').map(x => q(toLinuxPath(x))).join(' ')}` };
  if (!Object.hasOwn(A, n)) return { unknown: w[0] };
  const f = {}, pos = []; for (const x of r) if (/^\/[a-z?](:.*)?$/i.test(x)) f[x[1].toLowerCase()] = true; else if (/^\/(all|im|pid|mir|e)$/i.test(x)) f[x.slice(1).toLowerCase()] = true; else pos.push(/^https?:/.test(x) ? x : q(toLinuxPath(x)));
  return { linux: `${A[n](pos.join(' '), f, r)} ${redir}`.trim().replace(/\s+$/, '') };
}
