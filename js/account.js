// The installed system's account and disk layout, plus password checks.
import { who } from './vfs.js';
const KEY = 'sprig.sys';
export const AUTO = () => [{ n: 'sda1', size: 0.5, fs: 'vfat', mount: '/boot/efi' }, { n: 'sda2', size: 109.3, fs: 'ext4', mount: '/' }];
export const WINDISK = () => [{ n: 'sda1', size: 0.5, fs: 'vfat', mount: '', label: 'EFI system partition' }, { n: 'sda2', size: 109.3, fs: 'ntfs', mount: '', label: 'Windows' }];
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
async function digest(pw, salt) {
  const e = new TextEncoder();
  if (globalThis.crypto?.subtle) { const k = await crypto.subtle.importKey('raw', e.encode(pw), 'PBKDF2', false, ['deriveBits']); return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: e.encode(salt), iterations: 120000 }, k, 256)); }
  let h = 5381n; for (const c of salt + pw) h = (h * 33n + BigInt(c.codePointAt(0))) & 0xffffffffffffffffn; return 'w' + h.toString(16);
}
export const seal = async pw => { const salt = hex(crypto.getRandomValues(new Uint8Array(12))); return { salt, hash: await digest(pw, salt) }; };
export const matches = async (pw, s) => !s?.hash || await digest(pw, s.salt) === s.hash;

export class Account {
  constructor(store) { this.store = store; }
  // null means Mint has not been installed on the practice disk.
  get() {
    try { const a = JSON.parse(this.store.getItem(KEY)); if (a?.user) return a; if (this.store.getItem('sprig.fs.v1')) return { user: 'mint', full: 'Mint User', host: 'practice', auto: false, grub: true, parts: AUTO(), legacy: true }; } catch { /* unreadable: treat as not installed */ }
    return null;
  }
  put(patch) { const a = { ...this.get(), ...patch }; delete a.legacy; this.store.setItem(KEY, JSON.stringify(a)); return a; }
  async check(pw) { return who.live || matches(pw, this.get()?.pw); }
  get locked() { return !who.live && !!this.get()?.pw; }
}
