/*
 * GİB e-Arşiv Portalı sayfasında çalışan küçük panel: panelden gönderilen ONAYLI taslakları listeler, kullanıcı "Taslak oluştur"a
 * (ya da "Hepsini sırayla oluştur"a) basınca çekirdeğin aktar() işlevini çalıştırır, sonucu saklar (panel sonra işler).
 * İmza bekleyen kayıtlar için isteğe bağlı otomatik belge kontrolü yapar. Giriş yapılmış sekme bunu depoya yazar ("portalSekmesi"):
 * panel o zaman yeni sekme açmaz, böylece her aktarımda yeniden giriş yapılmaz.
 */
(function () {
  'use strict';
  const C = globalThis.AlluluGib;
  const D = globalThis.AlluluGibDosya;
  if (!C || !D || document.getElementById('allulu-gib-kutu') || location.protocol !== 'https:') return;
  /** Panelde kuyruğa alındıktan sonra bu süreyi geçen paket aktarılmaz (onay arada değişmiş olabilir): panelden yeniden gönderilir */
  const PAKET_OMRU_MS = 2 * 3600 * 1000;
  const depo = (globalThis.chrome && chrome.storage && chrome.storage.local) || globalThis.__alluluDepo;
  if (!depo) return;
  const token = new URLSearchParams(location.search).get('token') || '';
  const test = /earsivportaltest/.test(location.hostname);
  const KILIT_MS = 120000;
  let calisiyor = false;
  let belgeSorgusu = false;
  let indirmeAktif = false;
  let topluIndirme = false;
  let belgeMesaji = '';
  let belgeHatasi = false;
  let ilerleme;
  let kucuk = false;
  let listeAcik = false;
  let sonTarama;
  const GUN = 86400000;
  /** Arşiv sırası (0.8.0): birden çok imzalı belge Faturalar sekmesi açılana kadar burada bekler (24 saat, en çok 15 belge) */
  const KUYRUK_OMRU_MS = GUN;
  const KUYRUK_SINIRI = 15;
  const bugun = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format();
  let baslangicTarihi = bugun();
  let bitisTarihi = bugun();
  const KANAL_ADI = { web: 'Web', trendyol: 'Trendyol', hepsiburada: 'Hepsiburada' };
  let otoZaman = 0;
  let otoZamanlayici;
  let otoKontrolSuruyor = false;
  let panelAcik = false;

  // Giriş yapılmış sekme "buradayım" der (10 sn'de bir). Panel son 40 sn içinde sinyal görürse yeni GİB sekmesi açmaz.
  if (token) {
    const sinyal = () => Promise.resolve(depo.set({ portalSekmesi: { zaman: Date.now(), test } })).catch(() => {});
    sinyal();
    setInterval(sinyal, 10000);
  }

  const kutu = document.createElement('div');
  kutu.id = 'allulu-gib-kutu';
  kutu.setAttribute('role', 'region');
  kutu.setAttribute('aria-label', 'Al Lulu Home Fatura Asistanı');
  document.body.appendChild(kutu);

  const tl = (k) => (k / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' TL';
  const el = (etiket, ozellik, ...cocuk) => {
    const e = document.createElement(etiket);
    Object.assign(e, ozellik || {});
    for (const c of cocuk) e.append(c);
    return e;
  };
  const dugme = (yazi, fn, ikincil) => {
    const b = el('button', { type: 'button', textContent: yazi, className: 'gib-button' + (ikincil ? ' gib-secondary' : '') });
    b.addEventListener('click', fn);
    if (calisiyor || topluIndirme) b.disabled = true;
    return b;
  };

  /** Kargo etiketi: paneldeki ortak etiket servisini açar (fatura öncesi ya da sonrası, tekil/toplu). Yeni etiket sistemi yok;
   *  barkod kanalın gerçek kargo numarasıdır, iptal/yanlış paket sunucuda engellenir. Sunucu sınırı 100 → parçalara bölünür. */
  const ETIKET_ADRESI = 'https://alluluhome.com/yonetim/siparisler/kargo-etiketi';
  function etiketAc(anahtarlar) {
    const tekil = [...new Set(anahtarlar.filter(Boolean))];
    for (let i = 0; i < tekil.length; i += 100) {
      const q = new URLSearchParams();
      for (const a of tekil.slice(i, i + 100)) q.append('id', a);
      window.open(ETIKET_ADRESI + '?' + q, '_blank', 'noopener');
    }
  }
  const etiketDugmesi = (yazi, anahtarlar) => {
    const b = dugme(yazi, () => etiketAc(anahtarlar), true);
    b.title = 'Panelde 100×100 mm kargo etiketi PDF’i açılır (panelde giriş yapmış olmalısınız).';
    return b;
  };

  async function oku() { return depo.get(['bekleyen', 'sonuclar', 'kilit']); }
  const depoAnahtari = (a) => test ? 'test:' + a : a;
  const sirali = (bekleyen) => Object.values(bekleyen).filter((p) => p.test === test).sort((a, b) => String(a.kuyrukTarihi || '').localeCompare(String(b.kuyrukTarihi || '')) || String(a.siparisNo).localeCompare(String(b.siparisNo)));

  async function ciz(mesaj, hata) {
    const { bekleyen = {}, sonuclar = {} } = await oku();
    const { gibAktarimSonucu } = await depo.get('gibAktarimSonucu');
    const liste = sirali(bekleyen);
    const eskiPaketVar = Object.values(bekleyen).some((p) => typeof p.test !== 'boolean');
    const surum = globalThis.chrome?.runtime?.getManifest().version;
    const simge = el('span', { className: 'gib-symbol' });
    simge.setAttribute('aria-hidden', 'true');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    const cizgi = document.createElementNS(svg.namespaceURI, 'path');
    cizgi.setAttribute('d', 'M5 3h10l4 4v14H5zM14 3v5h5M8 12h8m-8 4h8');
    cizgi.setAttribute('fill', 'none');
    cizgi.setAttribute('stroke', 'currentColor');
    cizgi.setAttribute('stroke-width', '1.5');
    svg.append(cizgi);
    simge.append(svg);
    const katla = dugme(kucuk ? 'Aç' : 'Küçült', () => { kucuk = !kucuk; ciz(); }, true);
    katla.className = 'gib-button gib-toggle';
    katla.disabled = false;
    katla.setAttribute('aria-expanded', String(!kucuk));
    const baslik = el('h2', { className: 'gib-title' }, 'Fatura Asistanı',
      el('span', { className: 'gib-version', textContent: 'Al Lulu Home' + (surum ? ' · ' + surum : '') + (test ? ' · Test' : '') }));
    kutu.replaceChildren(el('header', { className: 'gib-header' }, simge, baslik, katla));
    if (kucuk) return;
    if (token) {
      const kontrol = el('section', { className: 'gib-control' });
      const kilitli = belgeSorgusu || indirmeAktif || topluIndirme || calisiyor;
      const bas = el('input', { type: 'date', value: baslangicTarihi, max: bugun(), disabled: kilitli });
      const son = el('input', { type: 'date', value: bitisTarihi, max: bugun(), disabled: kilitli });
      bas.addEventListener('input', () => { baslangicTarihi = bas.value; });
      son.addEventListener('input', () => { bitisTarihi = son.value; });
      const hizliAralik = (etiket, fn) => {
        const b = el('button', { type: 'button', textContent: etiket, className: 'gib-chip', disabled: kilitli });
        b.addEventListener('click', () => { const [a, z] = fn(); baslangicTarihi = a; bitisTarihi = z; ciz(); });
        return b;
      };
      const simdiGun = bugun();
      const kisayollar = el('div', { className: 'gib-presets' },
        hizliAralik('Bugün', () => [simdiGun, simdiGun]),
        hizliAralik('Son 7 gün', () => [C.sonYediGun(simdiGun), simdiGun]),
        hizliAralik('Bu ay', () => [simdiGun.slice(0, 8) + '01', simdiGun]));
      const tara = dugme('Listele', () => aralikIsle(false), true);
      const indirAralik = dugme('Aralığı ZIP indir', () => aralikIsle(true));
      tara.disabled = indirAralik.disabled = kilitli;
      const eylemler = el('div', { className: 'gib-actions' }, indirAralik, tara);
      if (sonTarama?.alinamayanlar?.length && !kilitli) {
        eylemler.append(dugme(`Alınamayanları yeniden dene (${sonTarama.alinamayanlar.length})`, () => yenidenDene(), true));
      }
      kontrol.append(el('h3', { textContent: 'İmzalı faturalar' }), kisayollar,
        el('div', { className: 'gib-date-row' }, el('label', {}, 'Başlangıç', bas), el('label', {}, 'Bitiş', son)),
        eylemler);
      const bilgi = el('p', { className: 'gib-summary', textContent: belgeSorgusu ? 'Portal listesi okunuyor…' : '' });
      bilgi.setAttribute('role', 'status');
      if (!belgeSorgusu && sonTarama) {
        bilgi.textContent = sonTarama.hata ?? (sonTarama.baslangic + ' – ' + sonTarama.bitis + ' · ' + sonTarama.belgeler.length + ' onaylı, ' + sonTarama.imzaBekleyen + ' imza bekliyor.');
        if (sonTarama.hata) { bilgi.classList.add('gib-error'); bilgi.setAttribute('role', 'alert'); }
      }
      if (bilgi.textContent) kontrol.append(bilgi);
      const { ayar = {}, indirilenler = {}, gibAktarimKuyrugu = [], olusturulanlar: olusan = {} } = await depo.get(['ayar', 'indirilenler', 'gibAktarimKuyrugu', 'olusturulanlar']);
      const oto = el('input', { type: 'checkbox', checked: ayar.otomatikIndir !== false, disabled: kilitli });
      oto.addEventListener('change', async () => { const { ayar: a = {} } = await depo.get('ayar'); await depo.set({ ayar: { ...a, otomatikIndir: oto.checked } }); ciz(); });
      const aliciAdi = el('input', { type: 'checkbox', checked: ayar.dosyaAdindaAlici !== false, disabled: kilitli });
      aliciAdi.addEventListener('change', async () => {
        const { ayar: a = {} } = await depo.get('ayar');
        await depo.set({ ayar: { ...a, dosyaAdindaAlici: aliciAdi.checked } });
      });
      kontrol.append(el('div', { className: 'gib-options' },
        el('label', {}, oto, 'Panel taslağı imzalanınca otomatik indir' + (test ? '' : ' ve arşivle')),
        el('label', {}, aliciAdi, 'Dosya adına alıcı adını ekle'),
        el('p', { className: 'gib-hint', textContent: 'İndirilen ZIP’te resmî XML/HTML/PDF baytları değiştirilmeden Ad_Soyad_Kanal_Tutar_TL adıyla saklanır; Faturalar arşivine GİB’in ham paketi gönderilir.' })));
      const sirada = gibAktarimKuyrugu.filter((x) => Date.now() - x.zaman < KUYRUK_OMRU_MS).length;
      if (!test && sirada) kontrol.append(el('p', { textContent: `${sirada} belge Faturalar’a aktarılmayı bekliyor${panelAcik ? '.' : ': Faturalar sekmesini açın.'}` }));
      if (sonTarama?.belgeler?.length && !belgeSorgusu) {
        const liste = el('ul', { className: 'gib-list' });
        for (const b of sonTarama.belgeler) {
          const indirDugmesi = dugme((indirilenler[b.ettn] ? 'Yeniden indir' : 'İndir') + (test ? '' : ' ve arşivle'), () => belgeyiAl(b), true);
          indirDugmesi.disabled = kilitli;
          const meta = el('div', { className: 'gib-doc' }, el('strong', { textContent: b.no }));
          if (b.alici || b.tarih) meta.append(el('span', { textContent: [b.alici, b.tarih].filter(Boolean).join(' · ') }));
          if (indirilenler[b.ettn]) meta.append(el('span', { className: 'gib-badge', textContent: 'İndirildi' }));
          const panelKaydi = !test && olusan[String(b.ettn || '').toLowerCase()];
          liste.append(el('li', {}, meta, indirDugmesi, ...(panelKaydi ? [etiketDugmesi('Kargo etiketi', [panelKaydi.anahtar])] : [])));
        }
        const etiketli = test ? [] : sonTarama.belgeler.map((b) => olusan[String(b.ettn || '').toLowerCase()]?.anahtar).filter(Boolean);
        const ayrinti = el('details', { className: 'gib-results', open: listeAcik }, el('summary', { textContent: `Bulunan faturalar (${sonTarama.belgeler.length})` }),
          ...(etiketli.length > 1 ? [el('div', { className: 'gib-actions' }, etiketDugmesi(`Faturası kesilenlerin kargo etiketleri (${etiketli.length})`, etiketli))] : []), liste);
        ayrinti.addEventListener('toggle', () => { listeAcik = ayrinti.open; });
        kontrol.append(ayrinti);
      }
      if (belgeMesaji) {
        const indirmeDurumu = el('p', { className: 'gib-status' + (belgeHatasi ? ' gib-error' : ''), textContent: belgeMesaji });
        indirmeDurumu.setAttribute('role', belgeHatasi ? 'alert' : 'status');
        kontrol.append(indirmeDurumu);
      }
      if (ilerleme) kontrol.append(el('progress', { value: ilerleme.gecen, max: ilerleme.toplam, ariaLabel: 'İndirilen faturalar' }));
      if (!test && gibAktarimSonucu?.mesaj && Date.now() - gibAktarimSonucu.zaman < 20 * 60000) {
        const aktarim = el('p', { textContent: gibAktarimSonucu.mesaj });
        aktarim.setAttribute('role', 'status');
        kontrol.append(aktarim);
      }
      if (!test && sirada) kontrol.append(el('p', {}, el('a', { textContent: 'Faturalar arşivini aç', href: 'https://alluluhome.com/yonetim/finans/faturalar#gib-arsiv', target: '_blank', rel: 'noopener noreferrer' })));
      kutu.append(kontrol);
    }
    if (mesaj) {
      const m = el('div');
      m.setAttribute('role', hata ? 'alert' : 'status');
      m.style.cssText = `margin:8px 0;padding:10px 12px;border-radius:9px;white-space:pre-line;${hata ? 'background:#fdf1ef;color:#8f1f17;border:2px solid #c0392b' : 'background:#f0f8f2;color:#1f5b35;border:1px solid #9cc9a8'}`;
      if (hata) m.append(el('strong', { textContent: '⛔ SORUN VAR — bu taslak(lar)ı imzalamayın\n' }));
      m.append(document.createTextNode(mesaj));
      kutu.append(m);
    }
    const taslaklar = el('section', { className: 'gib-drafts' }, el('h3', { textContent: 'Fatura taslakları' }));
    kutu.append(taslaklar);
    // Kargo etiketleri (08.12.2026): taslak durumundan bağımsız ayrı bölüm. "Portalda taslak oluştur"dan sonra sipariş bekleyen
    // listesinden çıksa da imzadan önce/sonra etiketi buradan alınır (son 10 günde bu tarayıcıda oluşturulan taslaklar + bekleyenler).
    if (!test) {
      const { olusturulanlar: ol = {} } = await depo.get('olusturulanlar');
      const etiketListe = new Map();
      for (const p of liste) etiketListe.set(p.anahtar, { siparisNo: p.siparisNo, alici: (p.fatura || {}).aliciUnvan || `${(p.fatura || {}).aliciAdi || ''} ${(p.fatura || {}).aliciSoyadi || ''}`.trim(), durum: 'GİB’e gönderilecek' });
      for (const x of Object.values(ol)) {
        if (x.test || !x.anahtar || Date.now() - Number(x.zaman || 0) > 10 * GUN || etiketListe.has(x.anahtar)) continue;
        etiketListe.set(x.anahtar, { siparisNo: x.siparisNo, alici: x.alici || '', durum: 'GİB’de taslak / imzalı' });
      }
      if (etiketListe.size) {
        const bolum = el('section', { className: 'gib-drafts gib-etiketler' }, el('h3', { textContent: `Kargo etiketleri (${etiketListe.size})` }));
        bolum.append(el('div', { className: 'gib-actions' }, etiketDugmesi(`Hepsinin etiketini yazdır (${etiketListe.size})`, [...etiketListe.keys()])));
        const ayrinti = el('details', { className: 'gib-results' }, el('summary', { textContent: 'Tek tek yazdır' }));
        const ul = el('ul', { className: 'gib-list' });
        for (const [anahtar, x] of etiketListe) ul.append(el('li', {}, el('div', { className: 'gib-doc' }, el('strong', { textContent: 'Sipariş ' + x.siparisNo }), el('span', { textContent: [x.alici, x.durum].filter(Boolean).join(' · ') })), etiketDugmesi('Etiket', [anahtar])));
        ayrinti.append(ul);
        bolum.append(ayrinti, el('p', { className: 'gib-hint', textContent: 'Fatura kesilmeden önce de yazdırılabilir; barkod kanalın gerçek kargo numarasıdır.' }));
        kutu.append(bolum);
      }
    }
    if (!token) taslaklar.append(el('p', { textContent: 'Faturalarınızı görmek için GİB portalına giriş yapın.' }));
    if (eskiPaketVar) taslaklar.append(el('p', { textContent: 'Önceki sürümden bekleyen taslak var. Faturalar’dan yeniden sıraya alın.' }));
    if (!liste.length) {
      taslaklar.append(el('p', { className: 'gib-hint', textContent: Object.keys(sonuclar).length ? 'Taslak sonuçları panelde işlenecek.' : 'Bekleyen taslak yok.' }));
      return;
    }
    if (token && liste.length > 1) {
      taslaklar.append(dugme(`Hepsini sırayla oluştur (${liste.length})`, () => hepsini()));
    }
    if (!test && liste.length > 1) taslaklar.append(etiketDugmesi(`Kargo etiketlerini yazdır (${liste.length}) · fatura öncesi`, liste.map((p) => p.anahtar)));
    for (const p of liste) {
      const k = el('div', { className: 'gib-draft' });
      const f = p.fatura || {};
      const alici = f.aliciUnvan || `${f.aliciAdi || ''} ${f.aliciSoyadi || ''}`.trim();
      k.append(
        el('strong', { textContent: `${KANAL_ADI[p.kanal] || p.kanal} · Sipariş ${p.siparisNo}` }),
        el('div', { textContent: `${alici} · ${tl(p.toplam)} · ${(f.malHizmetTable || []).length} satır` }),
      );
      if (token) k.append(dugme('Portalda taslak oluştur', () => tekAktarDugme(p.anahtar)));
      if (!test) k.append(etiketDugmesi('Kargo etiketi', [p.anahtar]));
      k.append(dugme('Listeden çıkar', async () => {
        const { bekleyen: b = {}, sonuclar: s = {} } = await oku();
        delete b[depoAnahtari(p.anahtar)];
        // Test portalı canlı panelin kilidini kapatmaz; yalnız gerçek portaldaki çıkarma panele "iptal" olarak döner.
        if (!test) {
          s[p.anahtar] = {
            durum: 'iptal',
            anahtar: p.anahtar,
            ozet: p.ozet,
            siparisNo: p.siparisNo,
            mesaj: 'GİB aktarım kuyruğundan çıkarıldı; portala gönderilmedi.',
            tarih: new Date().toISOString(),
            test,
          };
        }
        await depo.set({ bekleyen: b, sonuclar: s });
        ciz('Listeden çıkarıldı; portala bir şey gönderilmedi.' + (test ? '' : ' Panele döndüğünüzde kilit kapatılır.'));
      }, true));
      taslaklar.append(k);
    }
    taslaklar.append(el('p', { className: 'gib-hint', textContent: 'SMS onayını GİB’in Düzenlenen Belgeler ekranından verin.' }));
  }

  /** Paket geçerli mi (süresi, kilidi)? Geçerliyse kilitler ve paketi döner; değilse hata metni fırlatır. */
  async function hazirla(anahtar) {
    const { bekleyen = {}, kilit = {} } = await oku();
    const anahtarDepo = depoAnahtari(anahtar);
    const paket = bekleyen[anahtarDepo];
    if (!paket || paket.test !== test) throw new Error('Bu taslak artık listede değil.');
    if (!paket.kuyrukTarihi || Date.now() - Date.parse(paket.kuyrukTarihi) > PAKET_OMRU_MS) {
      delete bekleyen[anahtarDepo];
      await depo.set({ bekleyen });
      throw new Error(`Sipariş ${paket.siparisNo}: aktarım paketi 2 saatten eski; onay arada değişmiş olabilir. Panelde yeniden “GİB’e Aktar”a basın.`);
    }
    if (kilit[anahtarDepo] && Date.now() - kilit[anahtarDepo] < KILIT_MS) throw new Error(`Sipariş ${paket.siparisNo} başka bir sekmede aktarılıyor; bekleyin.`);
    kilit[anahtarDepo] = Date.now();
    await depo.set({ kilit });
    return paket;
  }
  async function kilidiAc(anahtar) {
    const { kilit: k = {} } = await oku();
    delete k[depoAnahtari(anahtar)];
    await depo.set({ kilit: k });
  }
  async function sonucuSakla(paket, sonuc) {
    const { bekleyen = {}, sonuclar = {} } = await oku();
    // Panelden oluşturulan taslağı hatırla: imzalanınca kendiliğinden indirilir, dosya adı ve panel eşleşmesi buradan gelir
    if ((sonuc.durum === 'taslak' || sonuc.durum === 'mevcut') && /^[0-9a-f-]{36}$/i.test(String(sonuc.ettn || ''))) {
      const { olusturulanlar: o = {} } = await depo.get('olusturulanlar');
      for (const [e, x] of Object.entries(o)) if (Date.now() - Number(x.zaman || 0) > 10 * GUN) delete o[e];
      const f = paket.fatura || {};
      o[String(sonuc.ettn).toLowerCase()] = { anahtar: paket.anahtar, ozet: paket.ozet, siparisNo: paket.siparisNo, kanal: paket.kanal, toplam: paket.toplam,
        alici: f.aliciUnvan || `${f.aliciAdi || ''} ${f.aliciSoyadi || ''}`.trim(), test, zaman: Date.now() };
      await depo.set({ olusturulanlar: o });
    }
    if (sonuc.durum !== 'hata') {
      if (!test) sonuclar[paket.anahtar] = { ...sonuc, anahtar: paket.anahtar, ozet: paket.ozet, siparisNo: paket.siparisNo, tarih: new Date().toISOString(), test };
      delete bekleyen[depoAnahtari(paket.anahtar)];
    }
    await depo.set({ sonuclar, bekleyen });
  }
  const baglam = () => ({ fetch: globalThis.fetch.bind(globalThis), kok: location.origin, token, test });

  function indir(blob, ad) {
    let adres;
    try {
      adres = URL.createObjectURL(blob);
      const a = el('a', { href: adres, download: ad, hidden: true, referrerPolicy: 'no-referrer' });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(adres), 30_000);
    } catch {
      if (adres) URL.revokeObjectURL(adres);
      throw new C.GibHatasi('Tarayıcı dosya indirmeyi engelledi. Adres çubuğundan GİB sitesi için dosya indirme iznini açıp yeniden deneyin.');
    }
  }

  async function belgeyiAl(belge, otomatik) {
    if (indirmeAktif || topluIndirme || belgeSorgusu || calisiyor) return false;
    indirmeAktif = true;
    belgeHatasi = false;
    belgeMesaji = belge.no + ' indiriliyor…';
    let tamam = false;
    try {
      await ciz();
      const { ayar = {}, olusturulanlar = {} } = await depo.get(['ayar', 'olusturulanlar']);
      const bilgi = olusturulanlar[belge.ettn] && !!olusturulanlar[belge.ettn].test === test ? olusturulanlar[belge.ettn] : undefined;
      const kaynak = await C.onayliBelgeyiIndir(baglam(), belge);
      const { veri, tur, uzanti } = kaynak;
      const adlandirma = await D.belgeninDosyalari(kaynak, belge, bilgi, ayar.dosyaAdindaAlici !== false);
      const ad = adlandirma.ad + '.' + uzanti;
      const yenidenAdli = uzanti === 'zip' && adlandirma.dosyalar[0] !== kaynak;
      const blob = yenidenAdli
        ? D.zipOlustur(D.adlandir(adlandirma, belge, new Set()))
        : new Blob([veri], { type: tur });
      indir(blob, ad);
      tamam = true;
      const { indirilenler: ind = {} } = await depo.get('indirilenler');
      for (const [e, z] of Object.entries(ind)) if (Date.now() - Number(z) > 45 * GUN) delete ind[e];
      ind[belge.ettn] = Date.now();
      await depo.set({ indirilenler: ind });
      belgeMesaji = ad + (otomatik ? ' · Otomatik indirme başlatıldı.' : ' · İndirme başlatıldı.')
        + (yenidenAdli ? ' (orijinal baytlar korundu)' : ' (ham GİB dosyası)');
      if (adlandirma.eksik) belgeMesaji += ' Bazı dosya adı bilgileri doğrulanamadı.';
      if (!test && uzanti !== 'pdf') {
        if (veri.length > 4 * 1024 * 1024) { belgeMesaji += ' Arşiv yükleme sınırı 4 MB.'; return tamam; }
        const { gibAktarimKuyrugu: kuyruk = [] } = await depo.get('gibAktarimKuyrugu');
        const sira = kuyruk.filter((x) => Date.now() - Number(x.zaman || 0) < KUYRUK_OMRU_MS && x.ettn !== belge.ettn);
        if (sira.length >= KUYRUK_SINIRI) { belgeMesaji += ' Arşiv sırası dolu: Faturalar sekmesini açın, sıra boşalınca yeniden deneyin.'; return tamam; }
        const parcalar = [];
        for (let i = 0; i < veri.length; i += 32768) parcalar.push(String.fromCharCode(...veri.subarray(i, i + 32768)));
        sira.push({ ...belge, id: crypto.randomUUID(), ad, tur, base64: btoa(parcalar.join('')), zaman: Date.now(),
          ...(bilgi ? { taslakAnahtar: bilgi.anahtar, taslakOzet: bilgi.ozet } : {}) });
        await depo.set({ gibAktarimKuyrugu: sira });
        belgeMesaji += panelAcik ? ' Faturalar’a aktarılıyor.' : ' Faturalar sekmesi açılınca arşive aktarılır.';
        // Kullanıcının tıklamasıyla başladıysa ve Faturalar sekmesi kapalıysa bir kez açılır (otomatik indirmede açılmaz)
        if (!otomatik && !panelAcik) window.open('https://alluluhome.com/yonetim/finans/faturalar#gib-arsiv', '_blank', 'noopener');
      } else if (!test) belgeMesaji += ' Merkezi arşiv ve otomatik iletim için imzalı XML veya ZIP gerekiyor.';
    } catch (e) {
      belgeHatasi = true;
      belgeMesaji = (e instanceof C.GibHatasi && e.message) || (tamam ? belgeMesaji + ' Panele aktarılamadı.' : 'Belge indirilemedi. GİB’in İndir düğmesini kullanın.');
    } finally {
      indirmeAktif = false;
      await ciz();
    }
    return tamam;
  }

  async function aralikZip(tarama, hedefBelgeler = tarama.belgeler, ekAd = '') {
    const { ayar = {}, olusturulanlar = {} } = await depo.get(['ayar', 'olusturulanlar']);
    const dosyalar = [];
    const kullanilan = new Set();
    const hatalar = [];
    const alinamayanlar = [];
    let eksik = 0, asli = 0, indirilen = 0, boyut = 0, bolum = 0;
    const zipAdi = `Faturalar_${tarama.baslangic}_${tarama.bitis}${ekAd}`;
    const yaz = (ek = '') => {
      indir(D.zipOlustur(dosyalar), zipAdi + ek + '.zip');
      dosyalar.length = 0;
      boyut = 0;
    };
    ilerleme = { gecen: 0, toplam: hedefBelgeler.length };
    for (const b of hedefBelgeler) {
      belgeMesaji = `${ilerleme.gecen}/${ilerleme.toplam} işlendi · ${b.no}`;
      await ciz();
      try {
        const kaynak = await C.onayliBelgeyiIndir(baglam(), b);
        const kayit = olusturulanlar[b.ettn];
        const a = await D.belgeninDosyalari(kaynak, b, kayit && !!kayit.test === test ? kayit : undefined, ayar.dosyaAdindaAlici !== false);
        const girdiler = D.adlandir(a, b, kullanilan);
        const sonrakiBoyut = girdiler.reduce((t, d) => t + d.veri.byteLength, 0);
        if (dosyalar.length && (boyut + sonrakiBoyut > 96 * 1024 * 1024 || dosyalar.length + girdiler.length > 60_000)) yaz('_' + ++bolum);
        dosyalar.push(...girdiler);
        boyut += sonrakiBoyut;
        indirilen++;
        if (a.eksik) eksik++;
        if (a.asliKopya) asli++;
      } catch {
        hatalar.push(b.no);
        alinamayanlar.push(b);
      }
      ilerleme.gecen++;
    }
    tarama.alinamayanlar = alinamayanlar;
    if (hatalar.length && indirilen) dosyalar.push({ ad: 'Indirilemeyenler.txt', veri: new TextEncoder().encode(hatalar.join('\n')) });
    if (dosyalar.length) yaz(bolum ? '_' + ++bolum : '');
    belgeHatasi = hatalar.length > 0 || indirilen === 0;
    belgeMesaji = `${indirilen}/${hedefBelgeler.length} belge ZIP’e alındı (resmî baytlar korundu).`
      + (eksik ? ` ${eksik} belgenin alıcı, kanal veya tutar bilgisi eksik.` : '')
      + (asli ? ` ${asli} belge ham GİB ZIP’i olarak korundu.` : '')
      + (hatalar.length ? ` ${hatalar.length} belge alınamadı.` : '')
      + (bolum ? ` Arşiv ${bolum} parçaya ayrıldı.` : '');
  }

  async function yenidenDene() {
    if (!sonTarama?.alinamayanlar?.length || belgeSorgusu || calisiyor || topluIndirme || indirmeAktif) return;
    topluIndirme = true;
    belgeHatasi = false;
    try {
      await aralikZip(sonTarama, [...sonTarama.alinamayanlar], '_Tekrar');
    } catch (e) {
      belgeHatasi = true;
      belgeMesaji = e instanceof C.GibHatasi ? e.message : 'Yeniden indirme tamamlanamadı.';
    } finally {
      topluIndirme = false;
      ilerleme = undefined;
      await ciz();
    }
  }

  /**
   * İmza sonrası kendiliğinden indirme (0.8.0): yalnız bu eklentiyle oluşturulmuş, son 3 günde açılmış ve henüz indirilmemiş taslak
   * varken; sekme görünürken 45 sn'de bir ya da sekmeye dönülünce GİB listesi bir kez okunur. Bekleyen taslak yoksa portala istek atılmaz.
   */
  async function otomatikKontrol(zorla) {
    if (!token) return;
    const kalan = (zorla ? 10_000 : 40_000) - (Date.now() - otoZaman);
    if (otoKontrolSuruyor || calisiyor || belgeSorgusu || topluIndirme || indirmeAktif || kalan > 0) {
      if (zorla && otoZamanlayici === undefined) {
        otoZamanlayici = setTimeout(() => {
          otoZamanlayici = undefined;
          if (document.visibilityState === 'visible') otomatikKontrol(true);
        }, Math.max(kalan, 1000));
      }
      return;
    }
    otoKontrolSuruyor = true;
    try {
      const { ayar = {}, olusturulanlar = {}, indirilenler = {} } = await depo.get(['ayar', 'olusturulanlar', 'indirilenler']);
      if (ayar.otomatikIndir === false) return;
      const bekleyen = new Set(Object.entries(olusturulanlar)
        .filter(([e, x]) => !!x.test === test && !indirilenler[e] && Date.now() - Number(x.zaman || 0) < 3 * GUN)
        .map(([e]) => e));
      if (!bekleyen.size) return;
      otoZaman = Date.now();
      const tarih = bugun();
      const { belgeler } = await C.imzaliBelgeler(baglam(), C.sonYediGun(tarih), tarih);
      const yeni = belgeler.filter((b) => bekleyen.has(b.ettn));
      for (const b of yeni) await belgeyiAl(b, true);
      if (!yeni.length) await ciz();
    } catch {
      // Portal oturumu veya ağ kısa süreli kesilirse sonraki kontrol tekrar dener.
    } finally {
      otoKontrolSuruyor = false;
    }
  }

  async function aralikIsle(indirilecek) {
    if (belgeSorgusu || calisiyor || topluIndirme || indirmeAktif) return;
    belgeSorgusu = true;
    const baslangic = baslangicTarihi;
    const bitis = bitisTarihi;
    belgeMesaji = '';
    belgeHatasi = false;
    try {
      await ciz();
      try {
        sonTarama = { baslangic, bitis, alinamayanlar: [], ...await C.imzaliBelgeler(baglam(), baslangic, bitis, (a, b) => {
          const durum = kutu.querySelector('.gib-summary');
          if (durum) durum.textContent = `GİB sorgulanıyor · ${a} – ${b}`;
        }) };
      } catch (e) {
        sonTarama = { hata: e instanceof C.GibHatasi ? e.message : 'Portal listesi okunamadı. GİB oturumunuzu kontrol edin.' };
        return;
      }
      listeAcik = !indirilecek;
      belgeSorgusu = false;
      if (indirilecek && sonTarama.belgeler.length) {
        topluIndirme = true;
        try {
          await aralikZip(sonTarama);
        } catch (e) {
          belgeHatasi = true;
          belgeMesaji = e instanceof C.GibHatasi ? e.message : 'Toplu ZIP indirmesi tamamlanamadı.';
        }
      } else if (indirilecek) {
        belgeMesaji = 'Seçilen tarih aralığında onaylı fatura bulunamadı.';
      }
    } finally {
      belgeSorgusu = false;
      topluIndirme = false;
      ilerleme = undefined;
      await ciz();
    }
  }

  async function tekAktarDugme(anahtar) {
    if (calisiyor) return;
    calisiyor = true;
    let paket;
    try {
      paket = await hazirla(anahtar);
      await ciz('Aktarılıyor… Sayfayı kapatmayın.');
      const sonuc = await C.aktar(paket, baglam());
      await sonucuSakla(paket, sonuc);
      calisiyor = false;
      ciz(sonuc.mesaj, sonuc.durum === 'belirsiz');
    } catch (e) {
      calisiyor = false;
      ciz((e && e.message) || 'Aktarım başarısız.', true);
    } finally {
      calisiyor = false;
      if (paket) await kilidiAc(anahtar);
    }
  }

  async function hepsini() {
    if (calisiyor) return;
    calisiyor = true;
    const { bekleyen = {} } = await oku();
    const paketler = [];
    const atlanan = [];
    for (const p of sirali(bekleyen)) {
      try { paketler.push(await hazirla(p.anahtar)); } catch (e) { atlanan.push((e && e.message) || String(p.siparisNo)); }
    }
    let sonuc;
    try {
      sonuc = await C.aktarToplu(paketler, baglam(), {
        ilerleme: (i, n, p) => ciz(`Aktarılıyor ${i + 1}/${n} · Sipariş ${p.siparisNo}… Sayfayı kapatmayın.`),
        kaydet: async (p, r) => { await sonucuSakla(p, r); await kilidiAc(p.anahtar); },
      });
    } finally {
      for (const p of paketler) await kilidiAc(p.anahtar);
      calisiyor = false;
    }
    const tamam = sonuc.sonuclar.filter((r) => r.durum === 'taslak');
    const mevcut = sonuc.sonuclar.filter((r) => r.durum === 'mevcut');
    const son = sonuc.sonuclar[sonuc.sonuclar.length - 1];
    const satirlar = [`${tamam.length} taslak oluştu ve doğrulandı${tamam.length ? ': ' + tamam.map((r) => r.belgeNo || r.siparisNo).join(', ') : ''}.`];
    if (mevcut.length) satirlar.push(`${mevcut.length} siparişte portalda zaten belge vardı (yenisi açılmadı): ${mevcut.map((r) => r.siparisNo).join(', ')}.`);
    if (sonuc.durdu && son) satirlar.push(`DURDU — Sipariş ${son.siparisNo}: ${son.mesaj}`, `${sonuc.kalan} taslak listede bekliyor; sorunu çözüp yeniden başlatın.`);
    if (atlanan.length) satirlar.push('Atlanan: ' + atlanan.join(' · '));
    ciz(satirlar.join('\n'), sonuc.durdu || atlanan.length > 0);
  }

  ciz();
  if (globalThis.chrome && chrome.storage && chrome.storage.onChanged) chrome.storage.onChanged.addListener((d) => {
    if (d.panelSekmesi) panelAcik = Date.now() - Number(d.panelSekmesi.newValue?.zaman || 0) < 40_000;
    if ((d.bekleyen || d.gibAktarimSonucu || d.gibAktarimKuyrugu) && !calisiyor && !indirmeAktif) ciz();
  });
  Promise.resolve(depo.get('panelSekmesi')).then((r) => { panelAcik = Date.now() - Number(r?.panelSekmesi?.zaman || 0) < 40_000; }).catch(() => {});
  if (token) {
    setInterval(() => { if (document.visibilityState === 'visible') otomatikKontrol(); }, 45_000);
    window.addEventListener('focus', () => otomatikKontrol(true));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') otomatikKontrol(true); });
    setTimeout(() => otomatikKontrol(true), 1500);
  }
})();
