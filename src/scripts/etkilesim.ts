/**
 * Panelin ortak etkileşimleri (14.12.2026). Her ekranda aynı davranış; sayfa başına ayrı betik yazılmaz.
 *
 * Kurallar (Shopify kaydet çubuğu, NN/g bekleme süreleri, WCAG 2.2, Stripe/Linear arama penceresi):
 *  - Kaydet çubuğu yalnız değişiklik varken görünür. Sunucu yanıtı gelmeden "kaydedildi" denmez.
 *  - Basılan düğme hemen tepki verir; aynı form ikinci kez gönderilemez.
 *  - Başarı bildirimi 6 sn sonra kapanır (üstüne gelince durur), hata kapatılana kadar kalır.
 *  - Ctrl K her yerde arama penceresini, / sayfanın kendi aramasını açar; Ctrl S düzenlenen formu kaydeder.
 */

const yazarken = (el: Element | null) => !!el?.closest('input, textarea, select, [contenteditable="true"]');
const ikon = (ad: string, boy = 18) => `<svg width="${boy}" height="${boy}" aria-hidden="true"><use href="#i-${ad}"/></svg>`;
const kacis = (v: string) => v.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const depo = {
  oku: (ad: string) => { try { return localStorage.getItem(ad); } catch { return null; } },
  yaz: (ad: string, v: string) => { try { localStorage.setItem(ad, v); } catch { /* depolama kapalı */ } },
};

/* ───────────── 1. Bildirim ───────────── */

let kutu: HTMLElement | undefined;
function kapanir(el: HTMLElement, sure: number) {
  let kalan = sure, bas = 0, zaman = 0;
  const kapat = () => { el.classList.add('is-gizli'); setTimeout(() => el.remove(), 220); };
  const basla = () => { bas = Date.now(); zaman = window.setTimeout(kapat, kalan); };
  const dur = () => { clearTimeout(zaman); kalan -= Date.now() - bas; };
  el.querySelector('[data-toast-kapat]')?.addEventListener('click', kapat);
  if (!sure) return;
  el.addEventListener('pointerenter', dur); el.addEventListener('pointerleave', basla);
  el.addEventListener('focusin', dur); el.addEventListener('focusout', basla);
  basla();
}
/** Sağ altta bildirim. Hata kendiliğinden kapanmaz. */
export function bildirim(mesaj: string, hata = false) {
  if (!kutu) { kutu = document.createElement('div'); kutu.className = 'y-toastlar'; document.body.append(kutu); }
  const el = document.createElement('div');
  el.className = 'y-toast' + (hata ? ' y-toast--hata' : '');
  el.setAttribute('role', hata ? 'alert' : 'status');
  el.innerHTML = `${ikon(hata ? 'uyari' : 'tik-daire', 20)}<span>${kacis(mesaj)}</span><button type="button" data-toast-kapat aria-label="Bildirimi kapat">${ikon('kapat', 15)}</button>`;
  // Aynı mesaj üst üste yığılmaz
  [...kutu.children].find((x) => x.querySelector('span')?.textContent === mesaj)?.remove();
  kutu.append(el);
  kapanir(el, hata ? 0 : 6000);
}
/* Sunucudan gelen ?ok= iletisi: adresten silinir, yenilenince tekrar çıkmaz */
for (const el of document.querySelectorAll<HTMLElement>('[data-y-toast]')) {
  kapanir(el, 6000);
  try {
    const u = new URL(location.href);
    if (u.searchParams.has('ok')) { u.searchParams.delete('ok'); history.replaceState(null, '', u.pathname + u.search + u.hash); }
  } catch { /* önemli değil */ }
}
addEventListener('offline', () => bildirim('İnternet bağlantısı yok. Bağlantı gelene kadar kaydetmeyin.', true));
addEventListener('online', () => bildirim('İnternet bağlantısı geri geldi.'));

/* ───────────── 2. Kaydet çubuğu (form[data-editor]) ───────────── */

const cubuk = document.querySelector<HTMLElement>('[data-kaydet-cubugu]');
let cubukFormu: HTMLFormElement | undefined;
const kaydetDugmesi = (form: HTMLFormElement) => [...form.querySelectorAll<HTMLButtonElement>('button[type="submit"], button:not([type])'), ...document.querySelectorAll<HTMLButtonElement>(`button[type="submit"][form="${CSS.escape(form.id || '-')}"]`)]
  .find((b) => !b.disabled && (b.matches('[data-ana-kaydet]') || /kaydet|yayınla/i.test(b.textContent ?? '')) && !/taslak/i.test(b.textContent ?? ''));
document.addEventListener('y-kirli', (e) => {
  const form = e.target as HTMLFormElement;
  const sayi = (e as CustomEvent<number>).detail;
  if (!cubuk || form.hasAttribute('data-cubuksuz')) return;
  if (sayi) cubukFormu = form; else if (cubukFormu === form) cubukFormu = undefined;
  cubuk.hidden = !cubukFormu;
  document.body.classList.toggle('y-cubuk-acik', !!cubukFormu);
  if (cubukFormu) cubuk.querySelector('[data-kaydet-sayi]')!.textContent = sayi === 1 ? '1 değişiklik bekliyor' : `${sayi} değişiklik bekliyor`;
});
const kaydet = () => {
  if (!cubukFormu) return false;
  const b = kaydetDugmesi(cubukFormu);
  if (b) cubukFormu.requestSubmit(b); else cubukFormu.requestSubmit();
  return true;
};
cubuk?.querySelector('[data-kaydet-evet]')?.addEventListener('click', kaydet);
cubuk?.querySelector('[data-kaydet-hayir]')?.addEventListener('click', async () => {
  if (!cubukFormu || !(await onayla('Kaydedilmemiş değişiklikler silinsin mi?', { evet: 'Vazgeç ve sil', hayir: 'Düzenlemeye dön', tehlike: true }))) return;
  cubukFormu.dispatchEvent(new CustomEvent('y-vazgec', { bubbles: true }));
  location.reload();
});

/* ───────────── 3. Onay penceresi (data-onayla) ───────────── */

/** Tarayıcının çıplak kutusu yerine panelin kendi penceresi; odak ve Esc tarayıcıdan gelir (<dialog>). */
export function onayla(mesaj: string, { evet = 'Evet, devam et', hayir = 'Vazgeç', tehlike = false } = {}): Promise<boolean> {
  return new Promise((cevap) => {
    const d = document.createElement('dialog');
    d.className = 'y-modal y-onay';
    const [bas, ...kalan] = mesaj.split(/(?<=\?)\s+/);
    d.innerHTML = `<form method="dialog"><span class="y-onay__ikon${tehlike ? ' is-tehlike' : ''}">${ikon(tehlike ? 'uyari' : 'soru', 26)}</span><div><h2>${kacis(bas!)}</h2>${kalan.length ? `<p>${kacis(kalan.join(' '))}</p>` : ''}</div>
      <div class="y-onay__alt"><button class="btn btn--cizgi" value="hayir" autofocus>${kacis(hayir)}</button><button class="btn ${tehlike ? 'btn--tehlike-dolu' : 'btn--sepet'}" value="evet">${kacis(evet)}</button></div></form>`;
    d.addEventListener('close', () => { cevap(d.returnValue === 'evet'); d.remove(); });
    d.addEventListener('click', (e) => { if (e.target === d) d.close('hayir'); });
    document.body.append(d);
    d.showModal();
  });
}
/** Tek satırlık cevap isteyen pencere (ör. gerekçe). Vazgeçilirse undefined döner. */
export function sor(baslik: string, { aciklama = '', deger = '', evet = 'Tamam', enAz = 3, enCok = 120 } = {}): Promise<string | undefined> {
  return new Promise((cevap) => {
    const d = document.createElement('dialog');
    d.className = 'y-modal y-onay';
    d.innerHTML = `<form method="dialog"><span class="y-onay__ikon">${ikon('kalem', 24)}</span><div><h2>${kacis(baslik)}</h2>${aciklama ? `<p>${kacis(aciklama)}</p>` : ''}<input class="y-girdi y-onay__girdi" aria-label="${kacis(baslik)}" required minlength="${enAz}" maxlength="${enCok}" value="${kacis(deger)}" autofocus></div>
      <div class="y-onay__alt"><button type="button" class="btn btn--cizgi" data-vazgec>Vazgeç</button><button class="btn btn--sepet" value="evet">${kacis(evet)}</button></div></form>`;
    const girdi = d.querySelector('input')!;
    d.querySelector('[data-vazgec]')!.addEventListener('click', () => d.close('hayir'));
    d.addEventListener('close', () => { cevap(d.returnValue === 'evet' ? girdi.value.trim() : undefined); d.remove(); });
    d.addEventListener('click', (e) => { if (e.target === d) d.close('hayir'); });
    document.body.append(d);
    d.showModal(); girdi.select();
  });
}
const onaylanan = new WeakSet<Element>();
document.addEventListener('click', (e) => {
  const el = (e.target as Element).closest<HTMLElement>('[data-onayla]');
  if (!el) return;
  if (onaylanan.delete(el)) return;
  // Eksik zorunlu alan varsa önce o gösterilir, boşuna onay sorulmaz
  const form = el instanceof HTMLButtonElement && el.type === 'submit' && !el.formNoValidate ? el.form : null;
  if (form && !form.noValidate && !form.checkValidity()) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const tehlike = /sil|iptal|kaldır|reddet|geri alınamaz/i.test(`${el.dataset.onayla} ${el.textContent}`);
  void onayla(el.dataset.onayla!, { tehlike, evet: (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 34) || undefined }).then((tamam) => {
    if (tamam) { onaylanan.add(el); el.click(); } else el.focus();
  });
}, true);

/* ───────────── 4. Gönderim: düğme durumu, çift tıklama, ilerleme çizgisi, kaydırma yeri ───────────── */

const cizgi = document.createElement('i');
cizgi.className = 'y-ilerleme'; cizgi.setAttribute('aria-hidden', 'true');
document.body.append(cizgi);
let cizgiZaman = 0, cizgiBitis = 0;
/** 150 ms'den kısa işlerde hiç görünmez; dosya indirmede sayfa değişmediği için kendiliğinden kapanır */
const ilerle = () => {
  clearTimeout(cizgiZaman); clearTimeout(cizgiBitis);
  cizgiZaman = window.setTimeout(() => cizgi.classList.add('is-acik'), 150);
  cizgiBitis = window.setTimeout(dur, 12_000);
};
const dur = () => { clearTimeout(cizgiZaman); clearTimeout(cizgiBitis); cizgi.classList.remove('is-acik'); };

// Tam sayfa isteğinde sonuçların yenilendiğini duyur.
const surec = document.createElement('p');
surec.className = 'y-sonuc-bekliyor';
surec.setAttribute('role', 'status');
surec.hidden = true;
document.body.append(surec);
function sonucuBekle(form?: HTMLFormElement) {
  const alan = form?.closest('main');
  if (!alan) return;
  for (const el of alan.querySelectorAll<HTMLElement>('.y-tablo-kap, .y-tablo, [data-liste-sonuc]')) {
    if (el.closest('[data-y-sonuc-bekliyor]') || el.hasAttribute('aria-busy')) continue;
    el.setAttribute('aria-busy', 'true');
    el.dataset.ySonucBekliyor = '';
  }
  surec.hidden = false;
  surec.textContent = 'Sonuçlar yükleniyor…';
}
window.addEventListener('pageshow', () => {
  surec.hidden = true;
  for (const el of document.querySelectorAll('[data-y-sonuc-bekliyor]')) {
    el.removeAttribute('aria-busy');
    el.removeAttribute('data-y-sonuc-bekliyor');
  }
});
const mesgul = new Map<HTMLFormElement, HTMLElement | undefined>();
const birak = (form: HTMLFormElement) => { const b = mesgul.get(form); mesgul.delete(form); b?.removeAttribute('aria-busy'); b?.classList.remove('is-isleniyor'); };
document.addEventListener('submit', (e) => {
  const form = e.target;
  if (!(form instanceof HTMLFormElement) || form.method === 'dialog') return;
  if (mesgul.has(form)) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);
document.addEventListener('submit', (e) => {
  const form = e.target;
  if (!(form instanceof HTMLFormElement) || e.defaultPrevented || form.method === 'dialog') return;
  const b = (e as SubmitEvent).submitter ?? undefined;
  const yeniSekme = (b?.getAttribute('formtarget') ?? form.target) === '_blank';
  if (yeniSekme) return;
  ilerle();
  if (form.method !== 'post') {
    if (form.matches('[data-oto-suz], [data-filtre-form], .y-suzgec__tarih, .y-toolbar') && !form.hasAttribute('download')) {
      queueMicrotask(() => { if (!e.defaultPrevented) sonucuBekle(form); });
    }
    return;
  }
  mesgul.set(form, b);
  b?.setAttribute('aria-busy', 'true'); b?.classList.add('is-isleniyor');
  // İndirme gibi sayfayı değiştirmeyen gönderimler kilitli kalmasın; tek gönderimlik işlemler (data-tek-gonder) yanıt gelene kadar kilitlidir
  if (!form.hasAttribute('data-tek-gonder')) setTimeout(() => birak(form), 15_000);
  try { sessionStorage.setItem('y-kaydirma', JSON.stringify([location.pathname, scrollY, Date.now()])); } catch { /* depolama kapalı */ }
});
document.addEventListener('click', (e) => {
  const a = (e.target as Element).closest<HTMLAnchorElement>('a[href]');
  if (!a || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || a.target === '_blank' || a.hasAttribute('download')) return;
  const u = new URL(a.href, location.href);
  if (u.origin !== location.origin || (u.pathname === location.pathname && u.search === location.search)) return;
  ilerle();
});
addEventListener('pageshow', () => { dur(); for (const f of [...mesgul.keys()]) birak(f); });
/* Kaydedince aynı sayfaya dönülürse liste başa atlamaz (adres # ile bir yere gitmiyorsa) */
try {
  const [yol, y, t] = JSON.parse(sessionStorage.getItem('y-kaydirma') ?? '[]') as [string?, number?, number?];
  sessionStorage.removeItem('y-kaydirma');
  if (yol === location.pathname && y && t && Date.now() - t < 20_000 && !location.hash && !document.querySelector('.y-bildirim--hata')) scrollTo({ top: y, behavior: 'instant' });
} catch { /* depolama kapalı */ }

/* Kopyalama düğmesi bir an ✓ olur */
document.addEventListener('click', (e) => {
  const b = (e.target as Element).closest<HTMLElement>('[data-kopyala]');
  if (!b) return;
  b.classList.add('is-kopyalandi');
  setTimeout(() => b.classList.remove('is-kopyalandi'), 1300);
});

/* ───────────── 5. Arama ve komut penceresi (Ctrl K) ───────────── */

type Sonuc = { tur: string; baslik: string; alt: string; href: string; ikon: string; gorsel?: string };
const pencere = document.querySelector<HTMLDialogElement>('[data-panel-arama]');
if (pencere) {
  const girdi = pencere.querySelector<HTMLInputElement>('input[type="search"]')!;
  const canli = pencere.querySelector<HTMLElement>('[data-ara-canli]')!;
  const sonKul = pencere.querySelector<HTMLElement>('[data-ara-son]')!;
  const bosYazi = pencere.querySelector<HTMLElement>('[data-ara-yok]')!;
  const satir = (s: Sonuc) => `<a class="y-ara-satir" role="option" href="${kacis(s.href)}">${s.gorsel ? `<img src="${kacis(s.gorsel)}" alt="" width="34" height="34">` : `<i>${ikon(s.ikon, 19)}</i>`}<span><strong>${kacis(s.baslik)}</strong><small>${kacis(s.alt)}</small></span></a>`;
  const gorunen = () => [...pencere.querySelectorAll<HTMLAnchorElement>('.y-ara-satir')].filter((x) => !x.closest('[hidden]'));
  let secili = -1;
  const sec = (i: number) => {
    const l = gorunen(); if (!l.length) { secili = -1; return; }
    secili = (i + l.length) % l.length;
    const satir = l[secili]!;
    for (const onceki of pencere.querySelectorAll('[aria-selected="true"]')) {
      if (satir !== onceki) onceki.setAttribute('aria-selected', 'false');
    }
    satir.setAttribute('aria-selected', 'true');
    if (pencere.open) satir.scrollIntoView({ block: 'nearest' });
  };

  /* Son açılan ekranlar yalnız bu tarayıcıda tutulur; müşteri adı yazılmaz, sayfa başlığı yazılır */
  type Kayit = { b: string; h: string; i: string };
  const oku = (): Kayit[] => { try { const v = JSON.parse(depo.oku('y-son') ?? '[]') as unknown; return Array.isArray(v) ? v as Kayit[] : []; } catch { return []; } };
  const bu = { b: pencere.dataset.baslik ?? '', h: location.pathname + (new URLSearchParams(location.search).get('bolum') ? '?bolum=' + new URLSearchParams(location.search).get('bolum') : ''), i: pencere.dataset.ikon ?? 'panel-izgara' };
  if (bu.b) depo.yaz('y-son', JSON.stringify([bu, ...oku().filter((x) => x.h !== bu.h)].slice(0, 7)));

  const suz = () => {
    const q = girdi.value.trim().toLocaleLowerCase('tr');
    for (const g of pencere.querySelectorAll<HTMLElement>('[data-ara-grup]')) {
      let n = 0;
      for (const a of g.querySelectorAll<HTMLElement>('.y-ara-satir')) { const uyar = !q ? !a.hasAttribute('data-yalniz-ara') : (a.dataset.ara ?? a.textContent ?? '').toLocaleLowerCase('tr').includes(q); a.hidden = !uyar; if (uyar) n++; }
      g.hidden = n === 0;
    }
    sonKul.hidden = !!q || !sonKul.querySelector('a');
    for (const a of pencere.querySelectorAll<HTMLAnchorElement>('[data-ara-git]')) { a.hidden = !q; a.href = a.dataset.araGit! + encodeURIComponent(girdi.value.trim()); a.querySelector('strong')!.textContent = `“${girdi.value.trim()}” ${a.dataset.araNe}`; }
    pencere.querySelector<HTMLElement>('[data-ara-gitler]')!.hidden = !q;
    sec(0);
  };
  let istek = 0, bekle = 0;
  const ara = () => {
    clearTimeout(bekle);
    const q = girdi.value.trim(); const no = ++istek;
    if (q.length < 2) { canli.innerHTML = ''; canli.hidden = true; bosYazi.hidden = true; return; }
    bekle = window.setTimeout(async () => {
      pencere.classList.add('is-ariyor');
      try {
        const y = await fetch('/yonetim/ara?q=' + encodeURIComponent(q), { headers: { accept: 'application/json' } });
        if (!y.ok) throw new Error(String(y.status));
        const v = await y.json() as { sonuclar: Sonuc[]; eksik?: string };
        if (no !== istek) return;
        const gruplar = [...new Set(v.sonuclar.map((s) => s.tur))];
        canli.innerHTML = gruplar.map((t) => `<h3>${kacis(t)}</h3>${v.sonuclar.filter((s) => s.tur === t).map(satir).join('')}`).join('') + (v.eksik ? `<p class="y-ara-not">${kacis(v.eksik)}</p>` : '');
        canli.hidden = !canli.innerHTML;
        bosYazi.hidden = v.sonuclar.length > 0 || !!v.eksik;
        bosYazi.textContent = 'Sipariş, ürün veya müşteri bulunamadı.';
      } catch {
        if (no !== istek) return;
        canli.innerHTML = ''; canli.hidden = true; bosYazi.hidden = false;
        bosYazi.textContent = 'Arama şu an yapılamadı; bu “kayıt yok” anlamına gelmez. Aşağıdaki bağlantılarla listede arayın.';
      } finally { if (no === istek) { pencere.classList.remove('is-ariyor'); sec(0); } }
    }, 220);
  };
  girdi.addEventListener('input', () => { suz(); ara(); });
  pencere.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sec(secili + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sec(secili - 1); }
    // type=search kutusunda ilk Esc yalnız yazıyı siler; pencere tek basışta kapanmalı
    else if (e.key === 'Escape') { e.preventDefault(); pencere.close(); }
    else if (e.key === 'Enter' && e.target === girdi) { e.preventDefault(); const a = gorunen()[Math.max(0, secili)]; if (a) { a.click(); } }
  });
  pencere.addEventListener('click', (e) => { if (e.target === pencere || (e.target as Element).closest('[data-ara-kapat]')) pencere.close(); });
  pencere.querySelector('form')?.addEventListener('submit', (e) => e.preventDefault());
  const ac = () => {
    const l = oku().filter((x) => x.h !== bu.h).slice(0, 5);
    sonKul.innerHTML = l.length ? '<h3>Son kullanılanlar</h3>' + l.map((x) => satir({ tur: '', baslik: x.b, alt: 'Son açılan ekran', href: x.h, ikon: x.i })).join('') : '';
    // Listeyi kapalıyken hazırla. Görünmeyen tüm bağlantıların düzenini hesaplatma.
    girdi.value = '';
    ara();
    suz();
    if (!pencere.open) pencere.showModal();
    pencere.querySelector('.y-ara-govde')?.scrollTo(0, 0);
    if (document.activeElement !== girdi) girdi.focus({ preventScroll: true });
  };
  document.querySelector('[data-panel-ara]')?.addEventListener('click', ac);
  document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); ac(); } });
}

/* ───────────── 6. Kısayollar ───────────── */

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (!kaydet()) bildirim('Kaydedilecek değişiklik yok.'); return; }
  if (e.ctrlKey || e.metaKey || e.altKey || yazarken(document.activeElement)) return;
  if (e.key === '/') {
    const yerel = document.querySelector<HTMLInputElement>('main input[type="search"]:not([hidden])');
    if (yerel) { e.preventDefault(); yerel.focus(); yerel.select(); }
  } else if (e.key === 'Escape') {
    // Açık yan panel kapanır (sipariş çekmecesi, hızlı düzenleme); kaydedilmemiş değişiklik varsa çubuk uyarır
    const kapat = [...document.querySelectorAll<HTMLElement>('[data-panel-kayit]:not([hidden]) [data-panel-kapat]')].find((x) => x.offsetParent !== null);
    if (kapat && !document.querySelector('details[open].y-row-menu, details[open].y-ust-menu')) kapat.click();
  }
});

/* ───────────── 7. Başlığa basınca sıralanan tablo (table[data-siralanabilir]) ───────────── */

/** "12.999,50 TL", "−%3,2", "41 adet" → sayı; sayı yoksa metin */
const hucreDegeri = (h: HTMLTableCellElement | undefined): number | string => {
  const ham = h?.dataset.v ?? h?.textContent?.trim() ?? '';
  const m = /[−-]?\s*%?\s*\d[\d.]*(?:,\d+)?/.exec(ham);
  if (h?.dataset.v !== undefined && ham !== '' && Number.isFinite(Number(ham))) return Number(ham);
  if (!m || !/\d/.test(ham.slice(0, 4))) return ham.toLocaleLowerCase('tr');
  return Number(m[0].replace(/[\s%.]/g, '').replace('−', '-').replace(',', '.'));
};
for (const tablo of document.querySelectorAll<HTMLTableElement>('table[data-siralanabilir]')) {
  const basliklar = [...tablo.querySelectorAll<HTMLTableCellElement>('thead tr:last-child th')];
  basliklar.forEach((th, i) => {
    if (!th.textContent?.trim() || th.hasAttribute('data-sirasiz')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'y-sirala'; b.append(...th.childNodes); b.insertAdjacentHTML('beforeend', '<i aria-hidden="true"></i>');
    th.append(b);
    b.addEventListener('click', () => {
      const govde = tablo.tBodies[0]!; const satirlar = [...govde.rows];
      const yon = th.getAttribute('aria-sort') === 'descending' ? 1 : -1;
      basliklar.forEach((x) => x.removeAttribute('aria-sort'));
      th.setAttribute('aria-sort', yon === 1 ? 'ascending' : 'descending');
      satirlar.sort((x, y) => { const a = hucreDegeri(x.cells[i]), c = hucreDegeri(y.cells[i]); return typeof a === 'number' && typeof c === 'number' ? (a - c) * yon : typeof a === typeof c ? String(a).localeCompare(String(c), 'tr') * -yon : typeof a === 'number' ? -1 : 1; });
      govde.append(...satirlar);
    });
  });
}
/* Aynı karttaki görünümler arasında geçiş: [data-gecis] kutusu, düğmede data-gecis-ac, içerikte data-gecis-icerik */
for (const kap of document.querySelectorAll<HTMLElement>('[data-gecis]')) {
  const dugmeler = [...kap.querySelectorAll<HTMLButtonElement>('[data-gecis-ac]')];
  for (const b of dugmeler) b.addEventListener('click', () => {
    for (const x of dugmeler) x.setAttribute('aria-pressed', String(x === b));
    for (const x of kap.querySelectorAll<HTMLElement>('[data-gecis-icerik]')) x.hidden = x.dataset.gecisIcerik !== b.dataset.gecisAc;
  });
}

/* ───────────── 8. Dosya bırakma alanı ([data-birak] içinde tek input[type=file]) ───────────── */

for (const kap of document.querySelectorAll<HTMLElement>('[data-birak]')) {
  const girdi = kap.querySelector<HTMLInputElement>('input[type="file"]'); const yazi = kap.querySelector('strong'); const alt = kap.querySelector('small');
  if (!girdi || !yazi) continue;
  const [bosYazi, bosAlt] = [yazi.textContent, alt?.textContent ?? ''];
  const goster = () => {
    const f = [...(girdi.files ?? [])];
    kap.classList.toggle('is-dolu', f.length > 0);
    yazi.textContent = f.length === 1 ? f[0]!.name : f.length ? `${f.length} dosya seçildi` : bosYazi;
    if (alt) alt.textContent = f.length ? `${(f.reduce((t, x) => t + x.size, 0) / 1024 / 1024).toLocaleString('tr-TR', { maximumFractionDigits: 2 })} MB · değiştirmek için tıklayın` : bosAlt;
  };
  girdi.addEventListener('change', goster);
  for (const t of ['dragenter', 'dragover']) kap.addEventListener(t, () => kap.classList.add('is-ustunde'));
  for (const t of ['dragleave', 'drop']) kap.addEventListener(t, () => kap.classList.remove('is-ustunde'));
}

/* ───────────── 9. Kaynak çekmecesi: tutarı oluşturan kayıtlar sağdan açılır (/yonetim/finans/kaynak) ───────────── */

const KAYNAK_YOLU = '/yonetim/finans/kaynak';
let cekmece: HTMLDialogElement | undefined; let sonIstek = 0;
async function kaynakAc(adres: string) {
  if (!cekmece) {
    cekmece = document.createElement('dialog'); cekmece.className = 'y-cekmece'; cekmece.setAttribute('aria-labelledby', 'y-cekmece-baslik');
    cekmece.innerHTML = `<header><div><h2 id="y-cekmece-baslik" tabindex="-1">Yükleniyor</h2><small></small></div><a class="y-icon-button" target="_blank" rel="noopener" aria-label="Yeni sekmede aç" title="Yeni sekmede aç">${ikon('dis-baglanti')}</a><button type="button" class="y-icon-button" aria-label="Kapat">${ikon('kapat')}</button></header><div class="y-cekmece__govde"></div>`;
    cekmece.querySelector('button')!.addEventListener('click', () => cekmece!.close());
    cekmece.addEventListener('click', (e) => { if (e.target === cekmece) cekmece!.close(); });
    document.body.append(cekmece);
  }
  const istek = ++sonIstek; const bas = cekmece.querySelector('h2')!; const alt = cekmece.querySelector('small')!; const govde = cekmece.querySelector<HTMLElement>('.y-cekmece__govde')!;
  cekmece.querySelector<HTMLAnchorElement>('header a')!.href = adres;
  govde.setAttribute('aria-busy', 'true');
  if (!cekmece.open) { bas.textContent = 'Kayıtlar okunuyor'; alt.textContent = ''; govde.innerHTML = '<i class="y-iskelet y-iskelet--buyuk"></i><i class="y-iskelet"></i><i class="y-iskelet"></i><i class="y-iskelet"></i><i class="y-iskelet"></i>'; cekmece.showModal(); bas.focus(); }
  try {
    const r = await fetch(adres, { headers: { accept: 'text/html' } });
    const icerik = r.ok && !r.redirected ? new DOMParser().parseFromString(await r.text(), 'text/html').querySelector<HTMLElement>('[data-kaynak-icerik]') : null;
    if (istek !== sonIstek) return;
    if (!icerik) throw new Error('okunamadı');
    bas.textContent = icerik.dataset.baslik ?? 'Kaynak'; alt.textContent = icerik.dataset.donem ?? '';
    govde.replaceChildren(...icerik.childNodes); govde.scrollTop = 0;
  } catch {
    if (istek !== sonIstek) return;
    bas.textContent = 'Kayıtlar okunamadı'; alt.textContent = '';
    govde.innerHTML = '<p class="y-help">Bağlantı kurulamadı ya da oturum kapandı. Ekrandaki tutar değişmedi.</p>';
    const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn--cizgi'; b.textContent = 'Tekrar dene'; b.addEventListener('click', () => void kaynakAc(adres)); govde.append(b);
  } finally { if (istek === sonIstek) govde.removeAttribute('aria-busy'); }
}
document.addEventListener('click', (e) => {
  const a = (e.target as Element).closest<HTMLAnchorElement>(`a[href^="${KAYNAK_YOLU}"]`);
  if (!a || a.target === '_blank' || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || location.pathname === KAYNAK_YOLU) return;
  e.preventDefault(); void kaynakAc(a.href);
});
