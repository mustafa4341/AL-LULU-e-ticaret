/* Arama paneli: sayfaya gömülü katalogdan anında sonuç (sunucuya istek atmaz). Kural lib/arama.ts ile aynı. */
import { katalog, formatTL } from './katalog';
import { aramaNormalize, urunAra } from '../lib/arama';
import { gecerliSepetteIndirim, sepetteFiyat, type IstemciUrun } from '../lib/fiyat';
import { track } from './analitik';
import { cekmeceKapat } from './ui';
import { olcek } from './olcek';

const panel = document.getElementById('arama-paneli');
const girdi = panel?.querySelector<HTMLInputElement>('[data-arama-girdi]');
const temizleBtn = panel?.querySelector<HTMLButtonElement>('[data-arama-temizle]');
const liste = panel?.querySelector<HTMLElement>('[data-arama-sonuclar]');
const gruplarKap = panel?.querySelector<HTMLElement>('[data-arama-gruplar]');
const urunBaslik = panel?.querySelector<HTMLElement>('[data-arama-urun-baslik]');
const stokOneri = panel?.querySelector<HTMLElement>('[data-arama-stok-oneri]');
const durum = panel?.querySelector<HTMLElement>('[data-arama-durum]');
const tumu = panel?.querySelector<HTMLAnchorElement>('[data-arama-tumu]');
const wa = panel?.querySelector<HTMLAnchorElement>('[data-arama-wa]');
const oneri = panel?.querySelector<HTMLElement>('[data-arama-oneri]');
const form = panel?.querySelector<HTMLFormElement>('[data-arama-form]');

type KatBilgi = { id: string; ad: string; ikon: string; sayi: number };
const kategoriler: KatBilgi[] = (() => {
  try { return JSON.parse(panel?.dataset.kategoriler ?? '[]') as KatBilgi[]; } catch { return []; }
})();
const tumUrunler = Object.values(katalog.urunler);
const markalar = [...new Set(tumUrunler.map((u) => u.marka).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'tr'));
const stoktaOneCikanlar = [...tumUrunler]
  .filter((u) => u.maxAdet > 0)
  .sort((a, b) => Number(b.id === katalog.heroId) - Number(a.id === katalog.heroId))
  .slice(0, 4);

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
    <span class="arama-sonuc__ad">${sorgu ? vurgula(`${u.marka} ${u.kisaAd}`, sorgu) : esc(`${u.marka} ${u.kisaAd}`)}</span>
    <span class="arama-sonuc__fiyat">${fiyat}</span>
  </a></li>`;
}

let sonSorgu = '';
function ara(): void {
  if (!girdi || !liste || !durum || !tumu || !wa || !oneri) return;
  const sorgu = girdi.value.trim();
  sonSorgu = sorgu;
  if (temizleBtn) temizleBtn.hidden = !girdi.value.length;
  const norm = aramaNormalize(sorgu);
  const yeterli = norm.replace(/ /g, '').length >= 2;
  if (!yeterli) {
    liste.innerHTML = '';
    if (gruplarKap) { gruplarKap.innerHTML = ''; gruplarKap.hidden = true; }
    if (urunBaslik) urunBaslik.hidden = true;
    if (stokOneri) { stokOneri.innerHTML = ''; stokOneri.hidden = true; }
    durum.textContent = '';
    tumu.hidden = true;
    wa.hidden = true;
    oneri.hidden = false;
    return;
  }

  const eslesenKategoriler = kategoriler.filter((k) => aramaNormalize(k.ad).includes(norm));
  const eslesenMarkalar = markalar.filter((m) => aramaNormalize(m).includes(norm));
  const bulunan = urunAra(tumUrunler, sorgu, (u) => u.ara ?? '');

  if (gruplarKap) {
    const grupParcalari: string[] = [];
    if (eslesenKategoriler.length) {
      grupParcalari.push(`<div><p class="arama-oneri__baslik">Kategoriler</p><div class="arama-grup-etiketler">${eslesenKategoriler.map((k) => `<a class="cat-pill" href="/kategori/${encodeURIComponent(k.id)}">${ikonSvg(k.ikon, 15)}${esc(k.ad)}</a>`).join('')}</div></div>`);
    }
    if (eslesenMarkalar.length) {
      grupParcalari.push(`<div><p class="arama-oneri__baslik">Markalar</p><div class="arama-grup-etiketler">${eslesenMarkalar.map((m) => `<a class="cat-pill" href="/urunler?q=${encodeURIComponent(m)}">${esc(m)}</a>`).join('')}</div></div>`);
    }
    gruplarKap.innerHTML = grupParcalari.join('');
    gruplarKap.hidden = grupParcalari.length === 0;
  }

  if (urunBaslik) urunBaslik.hidden = bulunan.length === 0 || Boolean(gruplarKap?.hidden);
  liste.innerHTML = bulunan.slice(0, GOSTER).map((u) => sonucHtml(u, sorgu)).join('');
  durum.textContent = bulunan.length ? `${bulunan.length} ürün bulundu` : `“${sorgu}” ile eşleşen ürün bulunamadı.`;
  tumu.hidden = bulunan.length <= GOSTER;
  tumu.href = `/urunler?q=${encodeURIComponent(sorgu)}`;
  tumu.textContent = `Tüm sonuçları gör (${bulunan.length})`;
  wa.hidden = bulunan.length > 0;
  if (!bulunan.length) wa.href = `https://wa.me/${katalog.whatsapp}?text=${encodeURIComponent(`Merhaba, sitede şu ürünü bulamadım: ${sorgu}`)}`;
  oneri.hidden = bulunan.length > 0;
  if (stokOneri) {
    if (!bulunan.length && stoktaOneCikanlar.length) {
      stokOneri.innerHTML = `<p class="arama-oneri__baslik">Stokta öne çıkan ürünler</p><ul class="arama-sonuclar">${stoktaOneCikanlar.map((u) => sonucHtml(u, '')).join('')}</ul>`;
      stokOneri.hidden = false;
    } else {
      stokOneri.innerHTML = '';
      stokOneri.hidden = true;
    }
  }
}

if (girdi && panel) {
  let zaman: number | undefined;
  let gecmisAcik = false;
  const mobilBoyutla = () => {
    if (panel.hidden || innerWidth >= 700 || !window.visualViewport) {
      panel.style.removeProperty('--arama-boy');
      return;
    }
    const z = olcek();
    panel.style.setProperty('--arama-boy', `${Math.round(window.visualViewport.height / z)}px`);
  };
  window.visualViewport?.addEventListener('resize', mobilBoyutla, { passive: true });
  window.addEventListener('popstate', () => {
    if (!panel.hidden && gecmisAcik) {
      gecmisAcik = false;
      cekmeceKapat();
    }
  });
  new MutationObserver(() => {
    if (panel.hidden) {
      panel.style.removeProperty('--arama-boy');
      if (gecmisAcik) {
        gecmisAcik = false;
        if (history.state?.vitrinAra) history.back();
      }
    }
  }).observe(panel, { attributes: true, attributeFilter: ['hidden'] });

  temizleBtn?.addEventListener('click', () => {
    girdi.value = '';
    ara();
    girdi.focus({ preventScroll: true });
  });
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
  panel.addEventListener('click', (e) => {
    const a = (e.target as Element).closest<HTMLElement>('[data-arama-sonuc]');
    if (a && sonSorgu) track('search', { search_term: sonSorgu });
  });
  form?.addEventListener('submit', (e) => {
    const sorgu = girdi.value.trim();
    if (!sorgu) { e.preventDefault(); return; }
    track('search', { search_term: sorgu });
  });
  // Panel her açılışta önceki aramayı seçili gösterir ve mobilde klavye boyuna uyum sağlar
  panel.addEventListener('cekmece:acildi', () => {
    if (innerWidth < 700 && !history.state?.vitrinAra) {
      try { history.pushState({ ...(history.state ?? {}), vitrinAra: 1 }, ''); gecmisAcik = true; } catch { /* yoksay */ }
    }
    mobilBoyutla();
    if (girdi.value) { ara(); girdi.select(); }
  });
}
