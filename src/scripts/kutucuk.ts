/**
 * Üstüne gelince açılan kutucuk (panel 3.0, 13.12.2026).
 * Kullanım: <span data-kutucuk tabindex="0">…</span><template data-kutucuk-icerik>…</template>  (şablon, tetikleyicinin hemen ardından gelir)
 * - Fare: 300 ms sonra açılır, 220 ms sonra kapanır (kutuya geçerken kapanmaz). Klavye odağında hemen açılır, Esc kapatır.
 * - Dokunmatik: dokununca açılır, dışına dokununca kapanır. Bağlantı/düğme tetikleyicide dokunma asıl işlemi yapar.
 * - Tek kutu popover katmanında çizilir; taşan tablo içinde kırpılmaz. Önemli bilgi yalnız burada bırakılmaz.
 */
import { olcek } from './olcek';

const AC_MS = 300;
const KAPAT_MS = 220;
const BOSLUK = 8;
let kutu: HTMLDivElement | undefined;
let sahip: HTMLElement | undefined;
let zaman: number | undefined;

const tetik = (x: EventTarget | null) => (x instanceof Element ? x.closest<HTMLElement>('[data-kutucuk]') : null);
const iptal = () => { window.clearTimeout(zaman); zaman = undefined; };

function hazirla() {
  if (kutu) return kutu;
  kutu = document.createElement('div');
  kutu.className = 'y-kutucuk';
  kutu.id = 'y-kutucuk';
  kutu.setAttribute('role', 'tooltip');
  kutu.popover = 'manual';
  kutu.addEventListener('pointerenter', iptal);
  kutu.addEventListener('pointerleave', () => kapat(KAPAT_MS));
  document.body.append(kutu);
  return kutu;
}

function yerlestir(el: HTMLElement, k: HTMLElement) {
  const z = olcek();
  const r = el.getBoundingClientRect();
  const b = k.getBoundingClientRect();
  const alta = r.bottom + BOSLUK + b.height <= innerHeight || r.top < b.height + BOSLUK;
  const ust = alta ? r.bottom + BOSLUK : r.top - BOSLUK - b.height;
  const sol = Math.max(BOSLUK, Math.min(r.left + r.width / 2 - b.width / 2, innerWidth - b.width - BOSLUK));
  k.style.top = `${Math.max(BOSLUK, ust) / z}px`;
  k.style.left = `${sol / z}px`;
}

function ac(el: HTMLElement) {
  const sablon = el.nextElementSibling;
  if (!(sablon instanceof HTMLTemplateElement)) return;
  const k = hazirla();
  if (sahip && sahip !== el) sahip.removeAttribute('aria-describedby');
  sahip = el;
  k.replaceChildren(sablon.content.cloneNode(true));
  if (!k.matches(':popover-open')) k.showPopover();
  el.setAttribute('aria-describedby', k.id);
  yerlestir(el, k);
}
function kapat(ms = 0) {
  iptal();
  const is = () => {
    if (kutu?.matches(':popover-open')) kutu.hidePopover();
    sahip?.removeAttribute('aria-describedby');
    sahip = undefined;
  };
  if (ms) zaman = window.setTimeout(is, ms); else is();
}

document.addEventListener('pointerover', (e) => {
  if (e.pointerType !== 'mouse') return;
  const el = tetik(e.target);
  if (!el) return;
  iptal();
  if (el === sahip) return;
  zaman = window.setTimeout(() => ac(el), sahip ? 60 : AC_MS);
});
document.addEventListener('pointerout', (e) => {
  if (e.pointerType !== 'mouse' || !tetik(e.target)) return;
  if (tetik(e.relatedTarget) === tetik(e.target)) return;
  kapat(KAPAT_MS);
});
document.addEventListener('focusin', (e) => { const el = tetik(e.target); if (el?.matches(':focus-visible')) { iptal(); ac(el); } });
document.addEventListener('focusout', (e) => { if (tetik(e.target)) kapat(); });
document.addEventListener('click', (e) => {
  const el = tetik(e.target);
  if (!el) { if (sahip && !kutu?.contains(e.target as Node)) kapat(); return; }
  if (el.matches('a, button, summary')) return kapat();
  if (matchMedia('(pointer: coarse)').matches) { if (sahip === el) kapat(); else ac(el); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sahip) { e.stopPropagation(); kapat(); } }, true);
window.addEventListener('scroll', () => { if (sahip) kapat(); }, { passive: true, capture: true });
