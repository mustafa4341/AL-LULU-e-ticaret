/*
 * GİB e-Arşiv Portalı sayfasında çalışan küçük panel: panelden gönderilen ONAYLI taslakları listeler, kullanıcı "Taslak oluştur"a
 * (ya da "Hepsini sırayla oluştur"a) basınca çekirdeğin aktar() işlevini çalıştırır, sonucu saklar (panel sonra işler).
 * Kendiliğinden GİB'e hiçbir istek yapmaz. Giriş yapılmış portal sekmesi açıkken bunu depoya yazar ("portalSekmesi"):
 * panel o zaman yeni sekme açmaz, böylece her aktarımda yeniden giriş yapılmaz.
 */
(function () {
  'use strict';
  const C = globalThis.AlluluGib;
  if (!C || document.getElementById('allulu-gib-kutu') || location.protocol !== 'https:') return;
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
  let belgeMesaji = '';
  let sonTarama;
  let sorguTarihi = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format();
  const GUN = 86400000;
  /** Arşiv sırası (0.8.0): birden çok imzalı belge Faturalar sekmesi açılana kadar burada bekler (24 saat, en çok 15 belge) */
  const KUYRUK_OMRU_MS = GUN;
  const KUYRUK_SINIRI = 15;
  const bugun = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format();
  const KANAL_ADI = { web: 'Web', trendyol: 'Trendyol', hepsiburada: 'Hepsiburada' };
  const temizAd = (v, n) => Array.from(String(v || '').normalize('NFC').replace(/[^\p{L}\p{N}+,-]+/gu, '_').replace(/^_+|_+$/g, '')).slice(0, n).join('');
  /** İndirilen dosyanın adı: Ad_Soyad_Kanal_Tutar_SiparişNo_FaturaNo (panelden oluşturulan faturalarda); diğerlerinde fatura numarası */
  function dosyaAdi(belge, uzanti, bilgi) {
    if (!bilgi) return belge.no + '.' + uzanti;
    const tutar = Number.isFinite(bilgi.toplam) ? (bilgi.toplam / 100).toFixed(2).replace(/\.00$/, '').replace('.', ',') + 'TL' : '';
    return [temizAd(bilgi.alici, 32), KANAL_ADI[bilgi.kanal] || '', tutar, temizAd(bilgi.siparisNo, 34), belge.no].filter(Boolean).join('_') + '.' + uzanti;
  }
  let otoZaman = 0;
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
  kutu.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;width:min(380px,calc(100vw - 32px));max-height:70vh;overflow:auto;'
    + 'background:#fffdfa;color:#22180f;border:2px solid #9c6b30;border-radius:14px;box-shadow:0 10px 30px #0003;font:14px/1.45 system-ui,sans-serif;padding:12px 14px';
  document.body.appendChild(kutu);

  const tl = (k) => (k / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' TL';
  const el = (etiket, ozellik, ...cocuk) => {
    const e = document.createElement(etiket);
    Object.assign(e, ozellik || {});
    for (const c of cocuk) e.append(c);
    return e;
  };
  const dugme = (yazi, fn, ikincil) => {
    const b = el('button', { type: 'button', textContent: yazi });
    b.style.cssText = `margin-top:6px;padding:7px 12px;border-radius:9px;border:1px solid #9c6b30;cursor:pointer;font-weight:700;${ikincil ? 'background:#fff;color:#4d3b2a' : 'background:#3b281b;color:#fff'}`;
    b.addEventListener('click', fn);
    if (calisiyor) b.disabled = true;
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
    kutu.replaceChildren(el('strong', { textContent: 'Al Lulu Home · Fatura Asistanı' + (test ? ' (TEST)' : '') + (surum ? ' · ' + surum : '') }));
    if (token) {
      const kontrol = el('section');
      kontrol.style.cssText = 'margin-top:10px;border-bottom:1px solid #e6dccf;padding-bottom:10px';
      const tarih = el('input', { type: 'date', value: sorguTarihi, max: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format() });
      tarih.disabled = belgeSorgusu;
      tarih.setAttribute('aria-label', 'GİB araması bitiş tarihi');
      tarih.addEventListener('change', () => { sorguTarihi = tarih.value; });
      const tara = dugme('İmzalananları kontrol et', imzalilariAra, true);
      tara.disabled ||= belgeSorgusu || indirmeAktif;
      kontrol.append(el('label', {}, '7 günlük arama bitişi ', tarih), ' ', tara);
      const bilgi = el('p', { textContent: belgeSorgusu ? 'Portal listesi okunuyor…' : '' });
      bilgi.setAttribute('role', 'status');
      if (!belgeSorgusu && sonTarama) {
        bilgi.textContent = sonTarama.hata ?? (sonTarama.tarih + ' ile biten 7 gün: ' + sonTarama.belgeler.length + ' onaylı, ' + sonTarama.imzaBekleyen + ' imza bekliyor.');
        if (sonTarama.hata) bilgi.setAttribute('role', 'alert');
      }
      if (bilgi.textContent) kontrol.append(bilgi);
      const { ayar = {}, indirilenler = {}, gibAktarimKuyrugu = [] } = await depo.get(['ayar', 'indirilenler', 'gibAktarimKuyrugu']);
      const oto = el('input', { type: 'checkbox', checked: ayar.otomatikIndir !== false });
      oto.addEventListener('change', async () => { const { ayar: a = {} } = await depo.get('ayar'); await depo.set({ ayar: { ...a, otomatikIndir: oto.checked } }); ciz(); });
      kontrol.append(el('label', { style: 'display:block;margin-top:8px' }, oto, ' Panelden oluşturduğum faturalar imzalanınca kendiliğinden indir' + (test ? '' : ' ve arşivle')));
      const yeniler = (sonTarama?.belgeler ?? []).filter((b) => !indirilenler[b.ettn]);
      if (yeniler.length > 1 && !belgeSorgusu) {
        const toplu = dugme(`Yeni imzalananları indir${test ? '' : ' ve arşivle'} (${yeniler.length})`, () => hepsiniIndir(yeniler));
        toplu.disabled ||= indirmeAktif;
        kontrol.append(toplu);
      }
      const sirada = gibAktarimKuyrugu.filter((x) => Date.now() - x.zaman < KUYRUK_OMRU_MS).length;
      if (!test && sirada) kontrol.append(el('p', { textContent: `${sirada} belge Faturalar’a aktarılmayı bekliyor${panelAcik ? '.' : ': Faturalar sekmesini açın.'}` }));
      if (sonTarama?.belgeler?.length && !belgeSorgusu) {
        const liste = el('ul');
        for (const b of sonTarama.belgeler.slice(0, 50)) {
          const indir = dugme((indirilenler[b.ettn] ? 'Yeniden indir' : 'İndir') + (test ? '' : ' ve arşivle'), () => belgeyiAl(b), true);
          indir.disabled ||= indirmeAktif;
          liste.append(el('li', {}, b.no, indirilenler[b.ettn] ? ' ✓ ' : ' ', indir));
        }
        const ayrinti = el('details', { open: !!belgeMesaji }, el('summary', { textContent: 'Onaylı fatura numaraları' }), liste);
        if (sonTarama.belgeler.length > 50) ayrinti.append(el('p', { textContent: 'İlk 50 belge gösteriliyor. Tümünü GİB’den görüntüleyin.' }));
        kontrol.append(ayrinti);
      }
      if (belgeMesaji) {
        const indirmeDurumu = el('p', { textContent: belgeMesaji });
        indirmeDurumu.setAttribute('role', 'status');
        kontrol.append(indirmeDurumu);
      }
      if (!test && gibAktarimSonucu?.mesaj && Date.now() - gibAktarimSonucu.zaman < 20 * 60000) {
        const aktarim = el('p', { textContent: gibAktarimSonucu.mesaj });
        aktarim.setAttribute('role', 'status');
        kontrol.append(aktarim);
      }
      if (!test) kontrol.append(el('p', {}, 'Arşivleme için Faturalar sekmesini açık tutun. ',
        el('a', { textContent: 'Belgeleri Faturalar’da arşivle', href: 'https://alluluhome.com/yonetim/finans/faturalar#gib-arsiv', target: '_blank', rel: 'noopener noreferrer' })));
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
    if (!token) kutu.append(el('p', { textContent: 'Önce GİB portalına kendi kullanıcı adınızla giriş yapın. Giriş sonrası bu kutu aktarılmayı bekleyen taslakları gösterir.' }));
    if (eskiPaketVar) kutu.append(el('p', { textContent: 'Önceki sürümden bekleyen taslak var. Ortamını doğrulamak için Faturalar’dan yeniden sıraya alın.' }));
    if (!liste.length) {
      kutu.append(el('p', { textContent: Object.keys(sonuclar).length ? 'Sonuçlar panele dönünce işlenecek. Bekleyen taslak yok.' : 'Aktarılmayı bekleyen taslak yok. Panelde onaylı taslakta “GİB’e Aktar”a basın.' }));
      return;
    }
    if (token && liste.length > 1) {
      kutu.append(el('p', { textContent: `${liste.length} taslak bekliyor.` }), dugme(`Hepsini sırayla oluştur (${liste.length})`, () => hepsini()));
      kutu.append(el('p', { textContent: 'Sırayla tek tek oluşturulur; bir taslakta sorun çıkarsa durur ve size gösterir.' }));
    }
    for (const p of liste) {
      const k = el('div');
      k.style.cssText = 'margin-top:10px;padding:10px;border:1px solid #e6dccf;border-radius:10px;background:#fff';
      const f = p.fatura || {};
      const alici = f.aliciUnvan || `${f.aliciAdi || ''} ${f.aliciSoyadi || ''}`.trim();
      k.append(
        el('div', { textContent: `${p.kanal} · Sipariş ${p.siparisNo}` }),
        el('div', { textContent: `${alici} · ${tl(p.toplam)} · ${(f.malHizmetTable || []).length} satır` }),
      );
      if (token) k.append(dugme('Portalda taslak oluştur', () => tekAktarDugme(p.anahtar)));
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
      kutu.append(k);
    }
    kutu.append(el('p', { textContent: 'İmzalama (SMS onayı) portalda sizde kalır. Taslak oluştuktan sonra “Düzenlenen Belgeler”den kontrol edip imzalayın.' }));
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

  async function belgeyiAl(belge, otomatik) {
    if (indirmeAktif || belgeSorgusu || calisiyor) return false;
    indirmeAktif = true;
    belgeMesaji = belge.no + ' indiriliyor…';
    let tamam = false;
    try {
      await ciz();
      const { olusturulanlar = {} } = await depo.get('olusturulanlar');
      const bilgi = olusturulanlar[belge.ettn] && !!olusturulanlar[belge.ettn].test === test ? olusturulanlar[belge.ettn] : undefined;
      const { veri, tur, uzanti } = await C.onayliBelgeyiIndir(baglam(), belge);
      const ad = dosyaAdi(belge, uzanti, bilgi);
      const adres = URL.createObjectURL(new Blob([veri], { type: tur }));
      const a = el('a', { href: adres, download: ad, hidden: true, referrerPolicy: 'no-referrer' });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(adres), 30_000);
      tamam = true;
      const { indirilenler: ind = {} } = await depo.get('indirilenler');
      for (const [e, z] of Object.entries(ind)) if (Date.now() - Number(z) > 45 * GUN) delete ind[e];
      ind[belge.ettn] = Date.now();
      await depo.set({ indirilenler: ind });
      belgeMesaji = (otomatik ? 'İmzalandı, kendiliğinden indirildi: ' : '') + ad + (otomatik ? '.' : ' için tarayıcı indirmesi başlatıldı.');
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
      belgeMesaji = (e instanceof C.GibHatasi && e.message) || (tamam ? belgeMesaji + ' Panele aktarılamadı.' : 'Belge indirilemedi. GİB’in İndir düğmesini kullanın.');
    } finally {
      indirmeAktif = false;
      await ciz();
    }
    return tamam;
  }

  async function hepsiniIndir(liste) {
    let n = 0;
    for (const b of liste) if (await belgeyiAl(b)) n++;
    belgeMesaji = `${n}/${liste.length} belge indirildi.` + (test ? '' : panelAcik ? ' Faturalar’a aktarılıyor.' : ' Faturalar sekmesi açılınca arşive aktarılır.');
    await ciz();
  }

  /**
   * İmza sonrası kendiliğinden indirme (0.8.0): yalnız bu eklentiyle oluşturulmuş, son 3 günde açılmış ve henüz indirilmemiş taslak
   * varken; sekme görünürken 45 sn'de bir ya da sekmeye dönülünce GİB listesi bir kez okunur. Bekleyen taslak yoksa portala istek atılmaz.
   */
  async function otomatikKontrol(zorla) {
    if (!token || calisiyor || belgeSorgusu || indirmeAktif) return;
    if (Date.now() - otoZaman < (zorla ? 10_000 : 40_000)) return;
    const { ayar = {}, olusturulanlar = {}, indirilenler = {} } = await depo.get(['ayar', 'olusturulanlar', 'indirilenler']);
    if (ayar.otomatikIndir === false) return;
    const bekleyen = Object.entries(olusturulanlar).filter(([e, x]) => !!x.test === test && !indirilenler[e] && Date.now() - Number(x.zaman || 0) < 3 * GUN);
    if (!bekleyen.length) return;
    otoZaman = Date.now();
    let liste;
    try { liste = await C.imzaliBelgeler(baglam(), bugun()); } catch { return; }
    sonTarama = { tarih: bugun(), ...liste };
    const yeni = liste.belgeler.filter((b) => olusturulanlar[b.ettn] && !!olusturulanlar[b.ettn].test === test && !indirilenler[b.ettn]);
    for (const b of yeni) await belgeyiAl(b, true);
    if (!yeni.length) await ciz();
  }

  async function imzalilariAra() {
    if (belgeSorgusu || calisiyor || indirmeAktif) return;
    belgeSorgusu = true;
    const tarih = sorguTarihi;
    try {
      await ciz();
      sonTarama = { tarih, ...await C.imzaliBelgeler(baglam(), tarih) };
    } catch {
      sonTarama = { hata: 'Portal listesi okunamadı. Oturumunuzu ve GİB’deki Düzenlenen Belgeler ekranını kontrol edin.' };
    } finally {
      belgeSorgusu = false;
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
