// Shared interface pieces: menu bars, live window thumbnails, drag-to-select.
import { h } from './wm.js';

// spec: [[label, () => items]] where items use the desk.menu format.
export function menubar(d, spec) {
  const bar = h('div', { class: 'mb', role: 'menubar' });
  const show = b => { const r = b.getBoundingClientRect(); d.menu(r.left, r.bottom + 1, spec[b.dataset.i][1]()); document.querySelector('.ctx').dataset.bar = '1'; bar.querySelectorAll('.on').forEach(x => x.classList.remove('on')); b.classList.add('on'); };
  spec.forEach(([t], i) => bar.append(h('button', { role: 'menuitem', 'data-i': String(i), onclick: e => { e.stopPropagation(); show(e.currentTarget); }, onpointerenter: e => { if (document.querySelector('.ctx[data-bar]') && bar.querySelector('.on')) show(e.currentTarget); } }, t)));
  addEventListener('pointerdown', () => { if (!bar.isConnected) return; bar.querySelectorAll('.on').forEach(x => x.classList.remove('on')); }, true);
  return bar;
}

// A scaled, inert copy of a window, used by panel previews, Alt+Tab and the overview.
export function thumb(w, maxW, maxH) {
  const W = parseFloat(w.el.style.width) || 600, H = parseFloat(w.el.style.height) || 400, k = Math.min(maxW / W, maxH / H, 1), c = w.el.cloneNode(true);
  c.hidden = false; c.classList.add('active'); c.removeAttribute('role'); c.inert = true; c.getAnimations?.().forEach(a => a.cancel());
  Object.assign(c.style, { left: 0, top: 0, transform: `scale(${k})`, transformOrigin: '0 0', opacity: 1, zIndex: 0 });
  const A = w.el.querySelectorAll('canvas,textarea,input'), B = c.querySelectorAll('canvas,textarea,input'); A.forEach((a, i) => { if (a.tagName === 'CANVAS') B[i].getContext('2d').drawImage(a, 0, 0); else B[i].value = a.value; });
  c.querySelectorAll('iframe').forEach(f => f.remove());
  const box = h('div', { class: 'thumb', 'aria-hidden': 'true' }, c); box.style.width = W * k + 'px'; box.style.height = H * k + 'px';
  requestAnimationFrame(() => { const a = w.el.querySelector('.term:not([hidden])'), b = c.querySelector('.term:not([hidden])'); if (a && b) b.scrollTop = a.scrollTop || b.scrollHeight; });
  return box;
}

// Rubber-band selection. hit(elements) receives the items under the rectangle.
export function band(box, sel, hit) {
  box.addEventListener('pointerdown', e => {
    if (e.button || e.pointerType === 'touch' || e.target.closest(sel + ',button,input,.win') || e.offsetX > box.clientWidth) return;
    const x0 = e.clientX, y0 = e.clientY, r = h('div', { class: 'band' }); let on = false;
    const mv = q => { if (!on && Math.hypot(q.clientX - x0, q.clientY - y0) < 5) return; if (!on) { on = true; document.getElementById('root').append(r); } const l = Math.min(x0, q.clientX), t = Math.min(y0, q.clientY), w = Math.abs(q.clientX - x0), H = Math.abs(q.clientY - y0); Object.assign(r.style, { left: l + 'px', top: t + 'px', width: w + 'px', height: H + 'px' }); hit([...box.querySelectorAll(sel)].filter(i => { const b = i.getBoundingClientRect(); return b.left < l + w && b.right > l && b.top < t + H && b.bottom > t; })); };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); r.remove(); if (on) box.addEventListener('click', c => { c.stopImmediatePropagation(); }, { capture: true, once: true }); setTimeout(() => {}, 0); };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  });
}
