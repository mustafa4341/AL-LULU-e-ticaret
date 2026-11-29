/* Arama paneli: sayfaya gömülü katalogdan anında sonuç (sunucuya istek atmaz). Kural lib/arama.ts ile aynı. */
import { katalog, formatTL } from './katalog';
import { aramaNormalize, urunAra } from '../lib/arama';
import { gecerliSepetteIndirim, sepetteFiyat, type IstemciUrun } from '../lib/fiyat';
import { track } from './analitik';

const panel = document.getElementById('arama-paneli');
const girdi = panel?.querySelector<HTMLInputElement>('[data-arama-girdi]');
const liste = panel?.querySelector<HTMLElement>('[data-arama-sonuclar]');
const durum = panel?.querySelector<HTMLElement>('[data-arama-durum]');
const tumu = panel?.querySelector<HTMLAnchorElement>('[data-arama-tumu]');
const wa = panel?.querySelector<HTMLAnchorElement>('[data-arama-wa]');
const oneri = panel?.querySelector<HTMLElement>('[data-arama-oneri]');
const form = panel?.querySelector<HTMLFormElement>('[data-arama-form]');

const GOSTER = 8;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const ikonSvg = (ad: string, b = 20) => `<svg width="${b}" height="${b}" aria-hidden="true"><use href="#i-${ad}"/></svg>`;

/** Aranan kelimeyle başlayan sözcükleri vurgular (Türkçe harf farkını yok sayarak) */
function vurgula(metin: string, sorgu: string): string {
  const kelimeler = aramaNormalize(sorgu).split(' ').filter((k) => k.length >= 2);
  if (!kelimeler.length) return esc(metin);
  return metin.split(/(\s+)/).map((parca) => {
    const n = aramaNormalize(parca);
    return n && kelimeler.some((k) => n.startsWith(k)) ? `<mark>${esc(parca)}</mark>` : esc(parca);
  }).join('');
}

function sonucHtml(u: IstemciUrun, sorgu: string): string {
  const odenecek = sepetteFiyat(u.fiyat, gecerliSepetteIndirim(u));
  const gorsel = u.gorsel
    ? `<img src="${esc(u.gorsel)}" alt="" width="56" height="56" loading="lazy" decoding="async">`
    : `<span class="arama-sonuc__yok">${ikonSvg(u.ikon, 24)}</span>`;
  const fiyat = u.maxAdet > 0
    ? `${odenecek < u.fiyat ? '<small>Sepette</small>' : ''}${formatTL(odenecek)}`
    : '<small>Tükendi</small>';
  return `<li><a class="arama-sonuc" href="/urun/${encodeURIComponent(u.id)}" data-arama-sonuc="${esc(u.id)}">
    ${gorsel}
    <span class="arama-sonuc__ad">${vurgula(`${u.marka} ${u.kisaAd}`, sorgu)}</span>
    <span class="arama-sonuc__fiyat">${fiyat}</span>
  </a></li>`;
}

let sonSorgu = '';
function ara(): void {
  if (!girdi || !liste || !durum || !tumu || !wa || !oneri) return;
  const sorgu = girdi.value.trim();
  sonSorgu = sorgu;
  const yeterli = aramaNormalize(sorgu).replace(/ /g, '').length >= 2;
  if (!yeterli) {
    liste.innerHTML = '';
    durum.textContent = '';
    tumu.hidden = true;
    wa.hidden = true;
    oneri.hidden = false;
    return;
  }
  const bulunan = urunAra(Object.values(katalog.urunler), sorgu, (u) => u.ara ?? '');
  liste.innerHTML = bulunan.slice(0, GOSTER).map((u) => sonucHtml(u, sorgu)).join('');
  durum.textContent = bulunan.length ? `${bulunan.length} ürün bulundu` : `“${sorgu}” ile eşleşen ürün bulunamadı.`;
  tumu.hidden = bulunan.length <= GOSTER;
  tumu.href = `/urunler?q=${encodeURIComponent(sorgu)}`;
  tumu.textContent = `Tüm sonuçları gör (${bulunan.length})`;
  wa.hidden = bulunan.length > 0;
  if (!bulunan.length) wa.href = `https://wa.me/${katalog.whatsapp}?text=${encodeURIComponent(`Merhaba, sitede şu ürünü bulamadım: ${sorgu}`)}`;
  oneri.hidden = bulunan.length > 0;
}

if (girdi) {
  let zaman: number | undefined;
  girdi.addEventListener('input', () => { window.clearTimeout(zaman); zaman = window.setTimeout(ara, 60); });
  // Klavyede ↓ ile ilk sonuca geç
  girdi.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { liste?.querySelector<HTMLElement>('a')?.focus(); e.preventDefault(); }
  });
  liste?.addEventListener('keydown', (e) => {
    const linkler = Array.from(liste.querySelectorAll<HTMLElement>('a'));
    const i = linkler.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    if (e.key === 'ArrowDown') { linkler[i + 1]?.focus(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { (linkler[i - 1] ?? girdi).focus(); e.preventDefault(); }
  });
  liste?.addEventListener('click', (e) => {
    const a = (e.target as Element).closest<HTMLElement>('[data-arama-sonuc]');
    if (a && sonSorgu) track('search', { search_term: sonSorgu });
  });
  form?.addEventListener('submit', (e) => {
    const sorgu = girdi.value.trim();
    if (!sorgu) { e.preventDefault(); return; }
    track('search', { search_term: sorgu });
  });
  // Panel her açılışta önceki aramayı seçili gösterir (yeniden yazmak kolay olsun)
  panel?.addEventListener('cekmece:acildi', () => { if (girdi.value) girdi.select(); });
}
