/* Al Lulu Home — tek sayfa ödeme: doğrulama, özet, ön bilgilendirme, sunucuya sipariş gönderimi */
import { DEGISTI, adetAyarla, bosSepetOnerisi, odenecekFiyat, sepetKalemleri, sepetOzeti, satirHtml, toplamlarHtml, kuponIsleniyor, kuponKaydet } from './sepet';
import { formatTL } from './katalog';
import { satirlardanUrunler, track } from './analitik';
import { mesafeliSatisSozlesmesi, onBilgilendirmeFormu, type YasalSite, type YasalSiparis } from '../lib/yasal';

const $ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector<T>(s);
const $$ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => Array.from(r.querySelectorAll<T>(s));
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const ILLER = ['Adana','Adıyaman','Afyonkarahisar','Ağrı','Aksaray','Amasya','Ankara','Antalya','Ardahan','Artvin','Aydın','Balıkesir','Bartın','Batman','Bayburt','Bilecik','Bingöl','Bitlis','Bolu','Burdur','Bursa','Çanakkale','Çankırı','Çorum','Denizli','Diyarbakır','Düzce','Edirne','Elazığ','Erzincan','Erzurum','Eskişehir','Gaziantep','Giresun','Gümüşhane','Hakkari','Hatay','Iğdır','Isparta','İstanbul','İzmir','Kahramanmaraş','Karabük','Karaman','Kars','Kastamonu','Kayseri','Kilis','Kırıkkale','Kırklareli','Kırşehir','Kocaeli','Konya','Kütahya','Malatya','Manisa','Mardin','Mersin','Muğla','Muş','Nevşehir','Niğde','Ordu','Osmaniye','Rize','Sakarya','Samsun','Şanlıurfa','Siirt','Sinop','Şırnak','Sivas','Tekirdağ','Tokat','Trabzon','Tunceli','Uşak','Van','Yalova','Yozgat','Zonguldak'];
const satici = JSON.parse($('#satici-veri')?.textContent || '{}') as YasalSite;
const kok = $('[data-odeme-kok]')!;
const form = $<HTMLFormElement>('[data-odeme-form]')!;

function bosSepet(): void {
  const hero = bosSepetOnerisi();
  kok.innerHTML = `
    <div class="odeme-bos">
      <h1 style="font-size:36px">Sepetiniz boş</h1>
      <p class="muted" style="margin-top:8px">Ödeme adımına geçmek için önce sepetinize ürün ekleyin.</p>
      ${hero ? `<button class="btn btn--sepet odeme-bos__oneri" type="button" data-sepete-ekle data-tip="urun" data-id="${esc(hero.id)}" data-sessiz><span>${esc(hero.kisaAd)} ekle</span><span>${formatTL(odenecekFiyat(hero))}</span></button>` : ''}
      <p style="margin-top:16px"><a href="/urunler">Ürünlere göz atın</a></p>
    </div>`;
}

if (!sepetKalemleri().length) {
  bosSepet();
  document.addEventListener(DEGISTI, () => { if (sepetKalemleri().length) location.reload(); });
} else baslat();
kok.setAttribute("data-odeme-hazir", "");

function baslat(): void {
  /* ---------- Özet ---------- */
  const sepeteDon = () => { if (sepetOzeti().satirlar.length) location.reload(); };
  let gonderiliyor = false;
  const ciz = () => {
    const o = sepetOzeti();
    if (!o.satirlar.length) {
      document.removeEventListener(DEGISTI, ciz);
      bosSepet();
      document.addEventListener(DEGISTI, sepeteDon);
      return false;
    }
    $('[data-ozet-kalemler]')!.innerHTML = o.satirlar.map((s) => satirHtml(s)).join('');
    $('[data-ozet-toplamlar]')!.innerHTML = toplamlarHtml(o);
    $('[data-ozet-toplam]')!.textContent = formatTL(o.toplam);
    const taban = $<HTMLElement>('[data-gonder]')?.dataset.gonderTaban || 'Siparişi Tamamla';
    $('[data-gonder-etiket]')!.textContent = taban; // tutar butonda değil, özette (indirimle birlikte) görünür
    return true;
  };
  if (!ciz()) return;
  document.addEventListener(DEGISTI, ciz);
  $('[data-ozet-kalemler]')!.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('[data-kalem-arti], [data-kalem-eksi]');
    if (!b) return;
    e.stopPropagation();
    const [tip, ...p] = (b.dataset.kalemArti || b.dataset.kalemEksi)!.split(':');
    const k = sepetKalemleri().find((x) => x.tip === tip && x.id === p.join(':'));
    if (k && !gonderiliyor) adetAyarla(k.tip, k.id, k.adet + (b.hasAttribute('data-kalem-arti') ? 1 : -1));
  }, true);
  const ac = $('[data-ozet-ac]')!, ozet = $('[data-ozet]')!;
  ac.addEventListener('click', () => {
    const acik = ac.getAttribute('aria-expanded') !== 'true';
    ac.setAttribute('aria-expanded', String(acik));
    ozet.classList.toggle('is-kapali', !acik);
  });
  const ilkOzet = sepetOzeti();
  track('begin_checkout', { currency: 'TRY', value: ilkOzet.toplam, items: satirlardanUrunler(ilkOzet.satirlar) });

  /* ---------- Alanlar ---------- */
  const il = $<HTMLSelectElement>('#il')!;
  // Teslimat ve (ayrı) fatura adresinin il listesi
  $$<HTMLSelectElement>('select[data-il]').forEach((s) => ILLER.forEach((ad) => s.add(new Option(ad, ad))));
  const tel = $<HTMLInputElement>('[data-telefon]')!;
  const rakam = (v: string) => { let d = v.replace(/\D/g, ''); if (d.startsWith('90') && d.length > 11) d = d.slice(2); if (d.length && d[0] !== '0') d = '0' + d; return d.slice(0, 11); };
  tel.addEventListener('input', () => { const d = rakam(tel.value); tel.value = [d.slice(0, 4), d.slice(4, 7), d.slice(7, 9), d.slice(9, 11)].filter(Boolean).join(' '); });
  const kurumsal = $('[data-kurumsal]')!;
  $$<HTMLInputElement>('[data-fatura-tipi]').forEach((r) => r.addEventListener('change', () => {
    const acik = r.value === 'kurumsal' && r.checked;
    kurumsal.hidden = !acik;
    $$<HTMLInputElement>('input', kurumsal).forEach((i) => (i.required = acik));
  }));
  const ayni = $<HTMLInputElement>('[data-ayni-adres]')!, fAdres = $('[data-fatura-adres]')!;
  // Ayrı fatura adresi: ad soyad (bireyselde zorunlu), il, ilçe ve açık adres ayrı alanlar
  const faturaAlanlari = () => {
    const ayri = !ayni.checked;
    const kurumsalMi = (form.elements.namedItem('fatura_tipi') as RadioNodeList).value === 'kurumsal';
    fAdres.hidden = !ayri;
    for (const ad of ['fil', 'filce', 'fadres']) (form.elements.namedItem(ad) as HTMLInputElement).required = ayri;
    (form.elements.namedItem('fad') as HTMLInputElement).required = ayri && !kurumsalMi;
    $('[data-fad-ops]')!.hidden = !kurumsalMi;
  };
  ayni.addEventListener('change', faturaAlanlari);
  $$<HTMLInputElement>('[data-fatura-tipi]').forEach((r) => r.addEventListener('change', faturaAlanlari));

  type Alan = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  const gecerli = (el: Alan): boolean => {
    if (el.closest('[hidden]')) return true;
    let ok = el.checkValidity();
    if (ok && el === tel) ok = /^05\d{9}$/.test(rakam(el.value));
    if (ok && el.type === 'email' && el.value.trim()) ok = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(el.value.trim());
    const kap = el.closest('.alan, .onay-alan');
    kap?.classList.toggle('hatali', !ok);
    kap?.classList.toggle('gecerli', ok && el.type !== 'checkbox' && !!el.value.trim());
    el.setAttribute('aria-invalid', String(!ok));
    const h = kap?.querySelector<HTMLElement>('.hata');
    if (h) {
      if (!h.id) h.id = `${el.id || el.name}-hata`;
      const tanimlar = new Set(el.getAttribute('aria-describedby')?.split(/\s+/).filter(Boolean));
      if (ok) tanimlar.delete(h.id);
      else tanimlar.add(h.id);
      if (tanimlar.size) el.setAttribute('aria-describedby', [...tanimlar].join(' '));
      else el.removeAttribute('aria-describedby');
    }
    return ok;
  };
  $$<Alan>('input, select, textarea', form).forEach((el) => {
    el.addEventListener('blur', () => { if (el.value || el.type === 'checkbox') gecerli(el); });
    el.addEventListener('input', () => { if ((el.closest('.alan') || el.closest('.onay'))?.classList.contains('hatali')) gecerli(el); });
    el.addEventListener('change', () => { if (el.type === 'checkbox') gecerli(el); });
  });
  const deger = (ad: string) => ((form.elements.namedItem(ad) as Alan | null)?.value ?? '').trim();

  /* ---------- Taslak: sepete/ürüne bakıp geri dönünce yazılanlar kaybolmaz ----------
     Yalnız bu sekmede (sessionStorage) tutulur, sekme kapanınca silinir; sözleşme onayı her seferinde yeniden istenir. */
  const TASLAK = 'allulu_odeme_taslak';
  const TASLAK_ALANLARI = ['tel', 'eposta', 'ad', 'soyad', 'il', 'ilce', 'adres', 'not', 'firma', 'vd', 'vno', 'fad', 'fil', 'filce', 'fadres'];
  try {
    const t = JSON.parse(sessionStorage.getItem(TASLAK) || '{}') as Record<string, unknown>;
    for (const ad of TASLAK_ALANLARI) {
      const el = form.elements.namedItem(ad) as Alan | null;
      if (el && typeof t[ad] === 'string' && !el.value) el.value = t[ad] as string;
    }
    if (t.fatura_tipi === 'kurumsal') {
      const r = $<HTMLInputElement>('[data-fatura-tipi][value="kurumsal"]');
      if (r) { r.checked = true; r.dispatchEvent(new Event('change')); }
    }
    if (t.ayni_adres === false) { ayni.checked = false; ayni.dispatchEvent(new Event('change')); }
  } catch { /* taslak okunamazsa boş formla devam */ }
  const taslakKaydet = () => {
    try {
      const t: Record<string, unknown> = Object.fromEntries(TASLAK_ALANLARI.map((ad) => [ad, deger(ad)]));
      t.fatura_tipi = (form.elements.namedItem('fatura_tipi') as RadioNodeList).value;
      t.ayni_adres = ayni.checked;
      sessionStorage.setItem(TASLAK, JSON.stringify(t));
    } catch { /* gizli sekme vb. */ }
  };
  form.addEventListener('input', taslakKaydet);
  form.addEventListener('change', taslakKaydet);

  /* ---------- Ön bilgilendirme formu ve mesafeli satış sözleşmesi (siparişin güncel bilgileriyle) ---------- */
  const pencere = $<HTMLDialogElement>('[data-yasal-pencere]')!;
  const yasalVeri = (): YasalSiparis => {
    const o = sepetOzeti();
    const v = (ad: string) => deger(ad) || '—';
    const kurumsal = (form.elements.namedItem('fatura_tipi') as RadioNodeList).value === 'kurumsal';
    return {
      alici: { adSoyad: `${v('ad')} ${deger('soyad')}`.trim(), tel: v('tel'), eposta: deger('eposta') || undefined, adres: `${v('adres')}, ${v('ilce')} / ${v('il')}` },
      fatura: {
        tip: kurumsal ? 'kurumsal' : 'bireysel', firma: kurumsal ? v('firma') : undefined, vd: kurumsal ? v('vd') : undefined, vno: kurumsal ? v('vno') : undefined,
        adres: (form.elements.namedItem('ayni_adres') as HTMLInputElement).checked ? undefined
          : [deger('fad'), deger('fadres'), [deger('filce'), deger('fil')].filter(Boolean).join(' / ')].filter(Boolean).join(', ') || undefined,
      },
      satirlar: o.satirlar.map((r) => ({ ad: r.tip === 'set' ? `Set: ${r.ad}` : r.ad, sku: r.sku, icerik: r.icerik, adet: r.adet, birimFiyat: r.birimFiyat, indirim: r.indirim, toplam: r.toplam })),
      urunlerToplami: o.urunlerToplami, setIndirimi: o.setIndirimi, sepetIndirimi: o.sepetIndirimi, kargo: o.kargo, toplam: o.toplam,
    };
  };
  $$<HTMLButtonElement>('[data-yasal-ac]').forEach((b) => b.addEventListener('click', () => {
    const mss = b.dataset.yasalAc === 'mesafeli-satis';
    $('#yasal-baslik')!.textContent = mss ? 'Mesafeli Satış Sözleşmesi' : 'Ön Bilgilendirme Formu';
    $('[data-yasal-govde]')!.innerHTML = mss ? mesafeliSatisSozlesmesi(satici, yasalVeri()) : onBilgilendirmeFormu(satici, yasalVeri());
    pencere.showModal();
    $('[data-yasal-govde]')!.scrollTop = 0;
  }));
  $('[data-yasal-kapat]')!.addEventListener('click', () => pencere.close());
  pencere.addEventListener('click', (e) => { if (e.target === pencere) pencere.close(); });

  /* ---------- Gönderim ---------- */
  const hataKutu = $('[data-hata-ozeti]')!;
  const btn = $<HTMLButtonElement>('[data-gonder]')!;
  const hataGoster = (m: string) => { hataKutu.innerHTML = `<strong>${esc(m)}</strong>`; hataKutu.classList.add('is-visible'); hataKutu.focus(); hataKutu.scrollIntoView({ block: 'center', behavior: 'smooth' }); };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (gonderiliyor) return;
    const alanlar = $$<Alan>('input, select, textarea', form).filter((el) => el.required || el.type === 'email');
    const hatalilar = alanlar.filter((el) => !gecerli(el));
    if (hatalilar.length) {
      hataKutu.innerHTML = `<strong>${hatalilar.length} alanı kontrol edin.</strong>`;
      hataKutu.classList.add('is-visible');
      hatalilar[0]!.focus();
      hatalilar[0]!.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    hataKutu.classList.remove('is-visible');
    if (kuponIsleniyor()) { hataGoster('Kupon kontrolünün tamamlanmasını bekleyin.'); return; }
    ozet.inert = true;
    gonderiliyor = true;
    btn.disabled = true;
    btn.classList.add('is-yukleniyor');
    $('[data-gonder-etiket]')!.textContent = 'Sipariş oluşturuluyor…';
    const o = sepetOzeti();
    let sepet: string | null = null;
    try { sepet = localStorage.getItem('allulu_sepet_v2'); } catch { /* Depolama kapalı */ }
    const kurumsal = (form.elements.namedItem('fatura_tipi') as RadioNodeList).value === 'kurumsal';
    const gaUrunler = satirlardanUrunler(o.satirlar);
    track('add_shipping_info', { currency: 'TRY', value: o.toplam, shipping_tier: o.kargo ? 'Ücretli kargo' : 'Ücretsiz kargo', items: gaUrunler });
    try {
      const yanit = await fetch('/api/siparis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kalemler: sepetKalemleri(),
          kupon: o.kuponKodu,
          beklenenToplam: o.toplam,
          musteri: { ad: deger('ad'), soyad: deger('soyad'), tel: rakam(deger('tel')), eposta: deger('eposta') },
          teslimat: { il: deger('il'), ilce: deger('ilce'), adres: deger('adres'), not: deger('not') || undefined },
          fatura: {
            tip: kurumsal ? 'kurumsal' : 'bireysel',
            firma: kurumsal ? deger('firma') : undefined, vd: kurumsal ? deger('vd') : undefined, vno: kurumsal ? deger('vno') : undefined,
            ...((form.elements.namedItem('ayni_adres') as HTMLInputElement).checked ? {} : {
              adres: deger('fadres'), ad: deger('fad') || undefined, il: deger('fil'), ilce: deger('filce'),
            }),
          },
          onay: true,
        }),
      });
      const veri = await yanit.json().catch(() => ({}));
      if (!yanit.ok) {
        if (veri.kuponuSil) {
          kuponKaydet();
          document.querySelectorAll<HTMLFormElement>('[data-kupon]').forEach(form => form.hidden = true);
        }
        hataGoster(veri.hata || 'Sipariş oluşturulamadı. Lütfen tekrar deneyin.');
        if (veri.yenile) window.setTimeout(() => location.reload(), 2500);
        throw new Error('red');
      }
      track('purchase_intent', { transaction_id: veri.no, value: veri.toplam, currency: 'TRY' });
      // Satın alma (purchase) burada DEĞİL, ödeme gerçekten onaylanınca sipariş sayfasında gönderilir
      track('add_payment_info', { currency: 'TRY', value: veri.toplam, payment_type: veri.odemeUrl ? 'Kredi kartı' : 'Manuel ödeme', items: gaUrunler });
      const takip = `/siparis/${encodeURIComponent(veri.no)}?t=${encodeURIComponent(veri.token)}&yeni`;
      if (veri.odemeUrl) {
        const url = new URL(veri.odemeUrl);
        if (url.origin !== 'https://www.paytr.com' || !/^\/odeme\/guvenli\/[a-zA-Z0-9_-]+$/.test(url.pathname)) {
          hataGoster('Ödeme ekranı açılamadı. Lütfen tekrar deneyin.');
          throw new Error('red');
        }
        try {
          sessionStorage.setItem('allulu_paytr_takip', JSON.stringify({
            ref: veri.odemeRef, no: veri.no, token: veri.token, sepet,
          }));
        } catch { /* Sipariş takip bağlantısı ekranda da bulunur. */ }
        $<HTMLIFrameElement>('[data-paytr-form]')!.src = url.href;
        $<HTMLAnchorElement>('[data-paytr-takip]')!.href = takip;
        form.hidden = true;
        const ekran = $('[data-paytr-ekran]')!;
        ekran.hidden = false;
        document.removeEventListener(DEGISTI, ciz);
        ozet.querySelector('[data-kupon]')?.remove();
        ozet.inert = false;
        // Ödeme penceresi açıldıktan sonra sepet değiştirilemez: özet +/− düğmeleri olmadan yeniden çizilir (denetim AUD-027)
        $('[data-ozet-kalemler]')!.innerHTML = sepetOzeti().satirlar.map((x) => satirHtml(x, false)).join('');
        $('[data-paytr-baslik]')!.focus();
        ekran.scrollIntoView({ block: 'start' });
        return;
      }
      try { sessionStorage.removeItem(TASLAK); } catch { /* yok say */ }
      location.href = takip;
    } catch (err) {
      if ((err as Error).message !== 'red') hataGoster('Bağlantı hatası. İnternetinizi kontrol edip tekrar deneyin.');
      gonderiliyor = false;
      ozet.inert = false;
      btn.disabled = false;
      btn.classList.remove('is-yukleniyor');
      ciz();
    }
  });
}
