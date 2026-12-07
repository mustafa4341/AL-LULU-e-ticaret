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
      if (sonTarama?.belgeler?.length && !belgeSorgusu) {
        const liste = el('ul');
        for (const b of sonTarama.belgeler.slice(0, 50)) {
          const indir = dugme('İndir' + (test ? '' : ' ve arşivle'), () => belgeyiAl(b), true);
          indir.disabled ||= indirmeAktif;
          liste.append(el('li', {}, b.no, ' ', indir));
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
    if (sonuc.durum !== 'hata') {
      if (!test) sonuclar[paket.anahtar] = { ...sonuc, anahtar: paket.anahtar, ozet: paket.ozet, siparisNo: paket.siparisNo, tarih: new Date().toISOString(), test };
      delete bekleyen[depoAnahtari(paket.anahtar)];
    }
    await depo.set({ sonuclar, bekleyen });
  }
  const baglam = () => ({ fetch: globalThis.fetch.bind(globalThis), kok: location.origin, token, test });

  async function belgeyiAl(belge) {
    if (indirmeAktif || belgeSorgusu || calisiyor) return;
    indirmeAktif = true;
    belgeMesaji = belge.no + ' indiriliyor…';
    try {
      await ciz();
      const { veri, tur, uzanti } = await C.onayliBelgeyiIndir(baglam(), belge);
      const ad = belge.no + '.' + uzanti;
      const adres = URL.createObjectURL(new Blob([veri], { type: tur }));
      const a = el('a', { href: adres, download: ad, hidden: true, referrerPolicy: 'no-referrer' });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(adres), 30_000);
      belgeMesaji = ad + ' için tarayıcı indirmesi başlatıldı.';
      if (!test && uzanti !== 'pdf') {
        if (veri.length > 4 * 1024 * 1024) { belgeMesaji += ' Arşiv yükleme sınırı 4 MB.'; return; }
        const { gibAktarimDosyasi } = await depo.get('gibAktarimDosyasi');
        if (gibAktarimDosyasi && Date.now() - gibAktarimDosyasi.zaman < 20 * 60000 && gibAktarimDosyasi.ettn !== belge.ettn) {
          belgeMesaji += ' Önceki belge panele aktarılmayı bekliyor. Faturalar sekmesini açın veya bu dosyayı oradan ekleyin.';
          return;
        }
        const parcalar = [];
        for (let i = 0; i < veri.length; i += 32768) parcalar.push(String.fromCharCode(...veri.subarray(i, i + 32768)));
        await depo.set({ gibAktarimDosyasi: { ...belge, id: crypto.randomUUID(), ad, tur, base64: btoa(parcalar.join('')), zaman: Date.now() } });
        belgeMesaji += ' Faturalar ekranına arşivlenmek üzere sıraya alındı.';
      } else if (!test) belgeMesaji += ' Merkezi arşiv ve otomatik iletim için imzalı XML veya ZIP gerekiyor.';
    } catch (e) {
      belgeMesaji = (e instanceof C.GibHatasi && e.message) || (belgeMesaji.includes('başlatıldı') ? belgeMesaji + ' Panele otomatik aktarılamadı.' : 'Belge indirilemedi. GİB’in İndir düğmesini kullanın.');
    } finally {
      indirmeAktif = false;
      await ciz();
    }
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
  if (globalThis.chrome && chrome.storage && chrome.storage.onChanged) chrome.storage.onChanged.addListener((d) => { if ((d.bekleyen || d.gibAktarimSonucu) && !calisiyor && !indirmeAktif) ciz(); });
})();
