// Everything before the desktop: firmware, boot menu, start-up splash, recovery and the login screen.
import { h } from './wm.js';
import { line } from './icons.js';
import { who } from './vfs.js';
import { Terminal } from './terminal.js';

const wait = ms => new Promise(r => setTimeout(r, ms));
const KERNEL = '7.0.0-practice', NAME = 'Linux Mint 27 Cinnamon';
export const mark = s => `<svg class="mark" width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true">${line('leaf').replace(/<\/?svg[^>]*>/g, '')}</svg>`;
export const avatar = (a, s = 96) => h('span', { class: 'ava', style: `width:${s}px;height:${s}px;font-size:${Math.round(s * .44)}px;background:${a.color || '#1c7a62'}`, 'aria-hidden': 'true' }, (a.full || a.user || '?').trim()[0]?.toUpperCase() || '?');

export function makeBoot(desk, root, api) {
  let handler = null, turn = 0; const acct = desk.acct;
  addEventListener('keydown', e => { if (!handler || ['Shift', 'Control', 'Alt', 'Meta', 'F11'].includes(e.key)) return; if (e.target.closest?.('input,textarea,select') && !/^F\d/.test(e.key) && !(e.ctrlKey && e.key === 'x')) return; if (handler(e.key, e) !== false) { e.preventDefault(); e.stopPropagation(); } }, true);
  // Each screen gets a ticket. Timers from an older screen check it and stop.
  const screen = (el, keys = null) => { desk.canKeys = false; handler = keys; root.replaceChildren(el); return ++turn; }, stale = t => t !== turn;
  const tty = (...kids) => h('div', { class: 'tty' }, ...kids), hint = (t, f) => h('button', { onclick: f }, t);
  const bios = () => ({ usbFirst: true, secure: true, ...desk.load('sprig.bios', {}) });
  const diskHasWindows = () => { const a = acct.get(); return a ? a.parts.some(p => p.fs === 'ntfs') : true; };

  /* ----- the computer, switched off ----- */
  function power() {
    const a = acct.get(), first = !a || a.legacy; let full = desk.canFull;
    const go = f => () => { if (full) desk.enterFull(); else if (!desk.canFull) desk.setLinux(true); f(); };
    const card = (dev, t, s, pri) => h('button', { class: 'dev' + (pri ? ' pri' : ''), onclick: go(() => { desk.save('sprig.usb', dev === 'usb'); firmware(dev); }) }, h('span', { html: line(dev === 'usb' ? 'usb' : 'disk', 30) }), h('span', {}, h('b', {}, t), h('small', {}, s)));
    const usb = card('usb', 'Start from the USB stick', a ? 'Try the live session, or install again' : 'Boot menu, live session, then the installer', first), disk = a && card('disk', 'Start from the hard disk', `Your installed Mint: ${a.user}@${a.host}`, !first);
    screen(h('main', { class: 'login off' }, h('div', { class: 'lbox land' }, h('span', { html: mark(54) }), h('h1', {}, 'Practise Linux Mint before you switch'), h('p', {}, 'Turn on this pretend computer and go through it all: the boot menu, the live session, the installer, the login screen and the desktop. Nothing here can touch your real computer.'),
      ...(first ? [usb, disk] : [disk, usb]), desk.canFull && h('label', { class: 'row chk' }, h('input', { type: 'checkbox', checked: true, onchange: e => { full = e.target.checked; } }), 'Use full screen'),
      h('button', { class: 'link', onclick: go(() => a ? (api.disk(), login()) : api.live()) }, a ? 'Skip to the login screen' : 'Skip to the desktop'),
      h('dl', { class: 'modes' }, h('dt', {}, 'Full screen'), h('dd', {}, 'Linux shortcuts and commands'), h('dt', {}, 'After Esc'), h('dd', {}, 'Windows shortcuts and commands'))), h('p', { class: 'fine' }, 'Hello Mint is an independent learning project. It is not an official Linux Mint site and is not affiliated with the Linux Mint team.')));
    root.querySelector('.dev.pri').focus();
  }

  /* ----- firmware ----- */
  async function firmware(dev) {
    const go = f => { turn++; f(); };
    const t = screen(h('div', { class: 'tty fw' }, h('div', { class: 'fwm' }, h('span', { html: mark(72) }), h('b', {}, 'Practice Computer')), h('div', { class: 'fwk' }, hint('F2  Setup', () => go(setup)), hint('F12  Boot menu', () => go(pick)))), k => { if (k === 'F2' || k === 'Delete') go(setup); else if (k === 'F12') go(pick); });
    await wait(2200); if (!stale(t)) start(dev || (desk.load('sprig.usb', false) && bios().usbFirst ? 'usb' : 'disk'));
  }
  function choices(title, items, foot, cls = '') {
    let i = 0; const list = h('div', { class: 'gl', role: 'listbox', 'aria-label': title }), foots = h('div', { class: 'gf' }, foot), draw = () => list.replaceChildren(...items.map((x, n) => h('button', { role: 'option', 'aria-selected': String(n === i), class: n === i ? 'on' : '', onpointerenter: () => { if (i !== n) { i = n; draw(); } }, onclick: () => x[1]() }, typeof x[0] === 'function' ? x[0]() : x[0]))); draw();
    return { el: h('div', { class: 'tty grub ' + cls }, h('h1', {}, title), list, foots), foots, draw, get i() { return i; }, key(k) { if (k === 'ArrowDown') i = Math.min(items.length - 1, i + 1); else if (k === 'ArrowUp') i = Math.max(0, i - 1); else if (k === 'Home') i = 0; else if (k === 'End') i = items.length - 1; else if (k === 'Enter' || k === 'ArrowRight') return items[i][1](); else return false; draw(); } };
  }
  function setup() {
    const b = bios(), put = () => { desk.save('sprig.bios', b); c.draw(); };
    const c = choices('Practice firmware setup', [[() => `First boot device     [ ${b.usbFirst ? 'USB stick' : 'Hard disk'} ]`, () => { b.usbFirst = !b.usbFirst; put(); }], [() => `Secure Boot           [ ${b.secure ? 'On' : 'Off'} ]`, () => { b.secure = !b.secure; put(); }], ['Save and restart', () => firmware()]], 'Up and Down choose, Enter changes. Every computer maker draws this screen differently.', 'bios'); screen(c.el, k => c.key(k) === false ? undefined : undefined);
  }
  function pick() { const usb = () => { desk.save('sprig.usb', true); start('usb'); }, c = choices('Boot menu', [['USB stick: Practice 8 GB', usb], [`Hard disk: ${acct.get() ? 'Linux Mint' : 'Windows'}`, () => start('disk')], ['Enter setup', setup]], 'Up and Down choose, Enter starts.', 'bios'); screen(c.el, k => { c.key(k); }); }
  function start(dev) { const a = acct.get(); if (dev === 'usb') return grub('usb'); if (!a) return windows(); if (a.grub === false) return a.parts.some(p => p.fs === 'ntfs') ? windows() : nothing(); grub('disk'); }
  function nothing() { screen(tty(h('p', {}, 'No bootable device found.'), h('p', {}, 'Mint is on the disk, but the GRUB boot menu was left out when it was installed.'), h('div', { class: 'row' }, hint('Open the boot menu', pick))), () => pick()); }
  function windows() { screen(h('div', { class: 'splash' }, h('h2', {}, 'Windows would start now'), h('p', { class: 'say' }, acct.get() ? 'You picked the other system on this disk. Restart to choose again.' : 'This pretend disk still has Windows on it. To try Mint, start from the USB stick.'), h('div', { class: 'row' }, h('button', { class: 'pri big', onclick: () => acct.get() ? firmware() : (desk.save('sprig.usb', true), firmware('usb')) }, acct.get() ? 'Restart' : 'Start from the USB stick'), h('button', { class: 'ghost big', onclick: power }, 'Turn off')))); root.querySelector('.pri').focus(); }

  /* ----- GRUB ----- */
  const script = (dev, extra = '') => dev === 'usb' ? `set gfxpayload=keep\nlinux /casper/vmlinuz boot=casper username=mint hostname=mint ${extra || 'quiet splash'} --\ninitrd /casper/initrd.lz` : `set gfxpayload=keep\nlinux /boot/vmlinuz-${KERNEL} root=/dev/${(acct.get()?.parts.find(p => p.mount === '/') || { n: 'sda2' }).n} ro ${extra || 'quiet splash'}\ninitrd /boot/initrd.img-${KERNEL}`;
  function grub(dev, sub) {
    const boot = (label, x) => Object.assign([label, () => run(dev, script(dev, x))], { src: script(dev, x) }), L = [];
    if (sub) L.push(boot(`${NAME}, with Linux ${KERNEL}`), boot(`${NAME}, with Linux ${KERNEL} (recovery mode)`, 'recovery nomodeset'));
    else if (dev === 'usb') L.push(boot(`Start ${NAME} 64-bit`), boot(`Start ${NAME} 64-bit (compatibility mode)`, 'nomodeset'), ['Check the integrity of the medium', medium], ['Boot from next volume', () => start('disk')], ['UEFI Firmware Settings', setup], ['Memory test', memtest]);
    else { L.push(boot(NAME), [`Advanced options for ${NAME}`, () => grub(dev, true)]); if (diskHasWindows()) L.push(['Windows Boot Manager (on /dev/sda1)', windows]); L.push(['Memory test', memtest], ['UEFI Firmware Settings', setup]); }
    let left = 10; const c = choices('GNU GRUB  version 2.14', L, ''), cd = h('p', { 'aria-live': 'off' }), stop = () => { left = -1; cd.textContent = ''; };
    const ed = () => { stop(); if (L[c.i].src) edit(dev, L[c.i].src, () => grub(dev, sub)); }, con = () => { stop(); shell(dev, () => grub(dev, sub)); };
    c.foots.append(h('p', {}, 'Use the up and down keys to choose, and Enter to start. Press e to edit the commands before starting, or c for a command line.'), h('div', { class: 'row' }, hint('e  Edit', ed), hint('c  Command line', con), sub && hint('Back', () => grub(dev))), cd);
    const say = () => { cd.textContent = `The highlighted entry will be started automatically in ${left}s.`; };
    const t = screen(c.el, k => { if (left >= 0) stop(); if (k === 'e') ed(); else if (k === 'c') con(); else if (sub && (k === 'Escape' || k === 'ArrowLeft' || k === 'Backspace')) grub(dev); else c.key(k); }); c.el.addEventListener('pointerdown', stop);
    if (!sub) { say(); (async () => { while (left > 0) { await wait(1000); if (stale(t) || left < 0) return; if (--left > 0) say(); } if (!stale(t)) L[c.i][1](); })(); }
  }
  function edit(dev, src, back) {
    const ta = h('textarea', { class: 'ge', spellcheck: 'false', 'aria-label': 'Boot commands' }); ta.value = "setparams 'Linux Mint'\n\n" + src.split('\n').map(l => '    ' + l).join('\n'); const go = () => run(dev, ta.value);
    screen(h('div', { class: 'tty grub' }, h('h1', {}, 'GNU GRUB  version 2.14'), ta, h('div', { class: 'gf' }, h('p', {}, 'Edits last for this start only. Try deleting "quiet splash" to watch the messages, or adding "recovery".'), h('div', { class: 'row' }, hint('Ctrl+X or F10  Start', go), hint('F9  Go back', back)))), (k, e) => { if (k === 'F10' || (k === 'x' && e.ctrlKey)) go(); else if (k === 'F9' || k === 'Escape') back(); else return false; }); ta.focus(); ta.setSelectionRange(0, 0);
  }
  function shell(dev, back) {
    const out = h('div', { class: 'go' }), inp = h('input', { 'aria-label': 'GRUB command', autocomplete: 'off', spellcheck: 'false' }), say = s => out.append(h('div', {}, s || '\u200b')); let mem = '';
    const C = { help: () => say('ls  cat  linux  initrd  boot  echo  clear  normal  reboot  halt'), ls: () => say(dev === 'usb' ? '(hd0) (hd0,gpt1) (hd1) (hd1,gpt2) (hd1,gpt1)' : '(hd0) (hd0,gpt2) (hd0,gpt1)'), echo: a => say(a.join(' ')), clear: () => out.replaceChildren(), normal: back, exit: back, reboot: () => firmware(), halt: power, cat: a => say(/hostname/.test(a[0]) && dev === 'disk' ? acct.get().host : `error: file '${a[0] || ''}' not found.`), linux: a => { mem = 'linux ' + a.join(' '); }, initrd: a => { mem += '\ninitrd ' + a.join(' '); }, boot: () => mem ? run(dev, mem) : say('error: you need to load the kernel first.') };
    inp.addEventListener('keydown', e => { if (e.key !== 'Enter') return; e.preventDefault(); const v = inp.value.trim(); inp.value = ''; say('grub> ' + v); const [k, ...a] = v.split(/\s+/); if (k) Object.hasOwn(C, k) ? C[k](a) : say(`error: can't find command '${k}'.`); });
    screen(h('div', { class: 'tty grub', onclick: () => inp.focus() }, h('h1', {}, 'GNU GRUB  version 2.14'), h('div', { class: 'gl gs' }, h('p', {}, 'A small set of commands works here. Type help to see them, or normal to go back.'), out, h('label', { class: 'gi' }, 'grub>', inp)), h('div', { class: 'gf' }, h('div', { class: 'row' }, hint('F9  Go back', back)))), k => { if (k === 'F9' || k === 'Escape') back(); else return false; }); inp.focus();
  }
  async function run(dev, src) {
    const l = /^\s*linux\s+(\S+)(.*)$/m.exec(src), good = l && /vmlinuz/.test(l[1]);
    if (!good || !/^\s*initrd\s+\S+/m.test(src)) { screen(tty(h('p', {}, good ? 'Kernel panic - not syncing: VFS: Unable to mount root fs' : `error: ${l ? `file '${l[1]}' not found` : 'you need to load the kernel first'}.`), h('p', {}, 'Press any key to go back to the menu.')), () => grub(dev)); root.firstChild.onclick = () => grub(dev); return; }
    const a = l[2], rec = /\b(recovery|single)\b/.test(a); desk.compat = /\bnomodeset\b/.test(a) && !rec; const A = acct.get();
    if (!await splash(dev, !/\bsplash\b/.test(a))) return; if (dev === 'disk' && A.crypt && !await unlock(A)) return; if (dev === 'usb') return api.live(); api.disk(); if (rec) return recovery(); if (A.auto) return api.session(); login();
  }

  /* ----- start-up ----- */
  const bootLog = dev => { const d = dev === 'usb' ? 'sdb1' : 'sda2', ok = s => ['ok', s]; return [`Linux version ${KERNEL} (practice kernel)`, 'x86/cpu: Browser Virtual CPU', 'Memory: 8010240K available', 'usb 1-1: new high-speed USB device', 'nvme/sata: sda 109.8 GiB', `${dev === 'usb' ? 'casper' : 'EXT4-fs'} (${d}): mounted filesystem`, 'systemd[1]: Set hostname', ok('Started Journal Service.'), ok('Finished Load Kernel Modules.'), ok('Reached target Local File Systems.'), ok('Started Network Manager.'), ok('Started Bluetooth service.'), ok('Started CUPS Scheduler.'), ok('Reached target Multi-User System.'), ok('Started Light Display Manager.'), ok('Reached target Graphical Interface.')]; };
  async function splash(dev, verbose, secs = 3200) {
    const log = h('div', { class: 'blog', hidden: !verbose }), logo = h('div', { class: 'bl', hidden: verbose }, h('span', { html: mark(96) }), h('div', { class: 'dots', html: '<i></i><i></i><i></i>' })), flip = () => { log.hidden = !log.hidden; logo.hidden = !log.hidden; };
    const t = screen(h('div', { class: 'splash plym', role: 'status', 'aria-label': 'Starting', onclick: flip }, logo, log), () => flip()), L = bootLog(dev); let ms = 0;
    for (const [i, x] of L.entries()) { ms += secs / L.length; log.append(h('div', {}, Array.isArray(x) ? [h('span', {}, '['), h('i', {}, '  OK  '), h('span', {}, `] ${x[1]}`)] : `[${(ms / 1000 + i / 97).toFixed(6).padStart(12)}] ${x}`)); await wait(secs / L.length); if (stale(t)) return false; } return true;
  }
  function unlock(A) { return new Promise(res => { const inp = h('input', { type: 'password', 'aria-label': 'Disk passphrase', autocomplete: 'off' }), msg = h('p', { role: 'alert' }), f = h('form', { onsubmit: async e => { e.preventDefault(); const { matches } = await import('./account.js'); if (await matches(inp.value, A.crypt)) return res(true); inp.value = ''; msg.textContent = 'That passphrase did not work. Try again.'; } }, h('label', {}, 'Please unlock disk sda2_crypt'), inp); screen(h('div', { class: 'splash plym' }, h('span', { html: mark(72) }), f, msg, h('button', { class: 'link', onclick: () => { res(false); power(); } }, 'Turn off'))); inp.focus(); }); }
  async function medium() {
    const out = h('div', { class: 'go' }), t = screen(tty(h('p', {}, 'Checking the integrity of the medium. This confirms the USB stick was written correctly.'), out)); for (const f of ['casper/vmlinuz', 'casper/initrd.lz', 'casper/filesystem.squashfs', 'boot/grub/grub.cfg', 'EFI/BOOT/BOOTx64.EFI', 'md5sum.txt']) { const r = h('div', {}, `${f} ...`); out.append(r); await wait(f.includes('squash') ? 1500 : 320); if (stale(t)) return; r.textContent = `${f} ... OK`; }
    out.append(h('p', {}, 'Check finished: no errors found. Press any key to restart.')); handler = () => firmware('usb'); root.firstChild.onclick = () => firmware('usb');
  }
  async function memtest() {
    const p = h('progress', { max: 100, value: 0 }), s = h('p', {}, ''), quit = () => firmware(), t = screen(h('div', { class: 'tty mem' }, h('h1', {}, 'Memory test'), h('p', {}, 'On a real computer this looks for faulty memory. Here it is a demonstration.'), p, s, h('div', { class: 'row' }, hint('Leave and restart', quit))), quit); const T = ['Address test', 'Moving inversions', 'Block move', 'Random numbers', 'Bit fade'];
    for (let pass = 1; ; pass++) for (let i = 0; i <= 100; i++) { p.value = i; s.textContent = `Pass ${pass}   ${T[Math.min(4, i / 20 | 0)]}   ${i}%   Errors: 0`; await wait(90); if (stale(t)) return; }
  }
  function recovery(note) {
    const say = (t, L) => async () => { const o = h('div', { class: 'go' }), k = screen(tty(h('p', {}, t), o)); for (const l of L) { await wait(420); if (stale(k)) return; o.append(h('div', {}, l)); } o.append(h('p', {}, 'Press any key to go back.')); handler = () => recovery(); root.firstChild.onclick = () => recovery(); }, dev = '/dev/' + (who.parts.find(p => p.mount === '/')?.n || 'sda2');
    const c = choices('Recovery menu', [['resume    Start normally', async () => { if (await splash('disk', true, 1600)) login(); }], ['clean     Try to make free space', say('Clearing the package cache', ['Reading package lists... Done', 'Building dependency tree... Done', '0 upgraded, 0 newly installed, 0 to remove.'])], ['dpkg      Repair broken packages', say('Repairing packages', ['Setting up packages...', 'Processing triggers for desktop-file-utils...', 'Nothing was broken.'])], ['fsck      Check all file systems', say('Checking file systems', [`${dev}: clean, 412044/7168000 files, 2890311/28652544 blocks`])], ['root      Open a root terminal', rescue]], h('p', {}, note || 'Forgot your password? Open the root terminal and type: passwd ' + who.user), 'bios'); screen(c.el, k => { c.key(k); });
  }
  function rescue() { const T = new Terminal(desk, { rescue: true, onExit: () => { T.dispose(); recovery(); } }), box = h('div', { class: 'tty resc' }); box.append(T.el); screen(box); T.focus(); }

  /* ----- login screen ----- */
  function credentials(a, ok, label) {
    const pw = acct.locked, inp = h('input', { type: 'password', placeholder: 'Password', 'aria-label': `Password for ${a.full}`, autocomplete: 'off' }), msg = h('p', { class: 'lmsg', role: 'alert' }), box = h('div', { class: 'lrow' }); let bad = 0, busy = false;
    const f = h('form', { class: 'cred', onsubmit: async e => { e.preventDefault(); if (busy) return; busy = true; inp.disabled = true; const good = !pw || await acct.check(inp.value); if (good) return ok(); await wait(500); busy = false; inp.disabled = false; inp.value = ''; msg.textContent = 'Incorrect password. Please try again.'; box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake'); inp.focus(); if (++bad === 2) f.append(h('button', { type: 'button', class: 'link', onclick: async () => { if (await desk.dialog({ title: 'Clear the practice password?', text: `On a real computer you would restart, open Advanced options, pick recovery mode, choose root and type "passwd ${a.user}". You can practise that here too, or just clear it now.`, ok: 'Clear password' })) { acct.put({ pw: null }); f.replaceWith(credentials(a, ok, label)); } } }, 'Forgot it?')); } }, avatar(a), h('h1', {}, a.full || a.user), box, msg);
    if (pw) box.append(inp, h('button', { class: 'pri go', 'aria-label': label, html: line('fwd', 18) })); else box.append(h('button', { class: 'pri big' }, label)); queueMicrotask(() => setTimeout(() => (pw ? inp : box.querySelector('button')).focus({ preventScroll: true }), 30)); return f;
  }
  const bar = (...x) => h('header', { class: 'gbar' }, h('span', {}, who.host), h('span', { class: 'grow' }), ...x, h('span', { class: 'clock' }));
  function login() {
    const a = who.live ? { user: 'mint', full: 'Live session user' } : acct.get(); if (!a) return power(); const S = { x11: 'Cinnamon (Default)', wayland: 'Cinnamon on Wayland', soft: 'Cinnamon (Software Rendering)' }; let ses = desk.conf.session in S ? desk.conf.session : 'x11';
    const pick = h('select', { 'aria-label': 'Desktop session', title: 'Desktop session', onchange: e => { ses = e.target.value; } }, Object.entries(S).map(([k, v]) => h('option', { value: k, selected: k === ses }, v)));
    screen(h('main', { class: 'login greet' }, bar(pick, h('span', { title: 'Keyboard layout' }, (desk.conf.kbd || 'us').toUpperCase()), h('button', { title: 'Restart', 'aria-label': 'Restart', html: line('reload', 17), onclick: () => shutdown('reboot') }), h('button', { title: 'Shut down', 'aria-label': 'Shut down', html: line('power', 17), onclick: () => shutdown('poweroff') })), credentials(a, async () => { desk.set('session', ses); who.session = ses === 'wayland' ? 'wayland' : 'x11'; root.firstChild.classList.add('leaving'); await wait(260); api.session(); }, 'Log in'))); desk.tick();
  }

  /* ----- shutting down ----- */
  async function shutdown(kind) {
    const live = who.live; desk.closeAll(); const t = screen(h('div', { class: 'splash plym', role: 'status' }, h('div', { class: 'bl' }, h('span', { html: mark(96) }), h('div', { class: 'dots', html: '<i></i><i></i><i></i>' })), h('p', {}, kind === 'reboot' ? 'Restarting' : 'Shutting down'))); await wait(1700); if (stale(t)) return;
    const next = () => { if (kind === 'reboot') firmware(); else power(); }; if (!live) return next();
    const out = () => { desk.save('sprig.usb', false); next(); }; screen(h('div', { class: 'splash plym' }, h('span', { html: mark(72) }), h('p', {}, 'Please remove the installation medium, then press Enter.'), h('button', { class: 'ghost big', onclick: out }, 'Remove the USB stick')), k => { if (k === 'Enter') out(); }); root.querySelector('button').focus();
  }
  return { power, firmware, login, shutdown, credentials, idle: () => { handler = null; turn++; } };
}
