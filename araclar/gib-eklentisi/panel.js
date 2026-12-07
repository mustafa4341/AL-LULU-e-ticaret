/*
 * Al Lulu Home panelinde (Finans → Faturalar) çalışan köprü:
 *  - "GİB'e Aktar" (tek) ya da "Toplu GİB'e aktar" düğmesine basılınca sayfadaki onaylı taslak paket(ler)ini, her biri için sunucuya
 *    sorduktan sonra eklenti deposuna koyar. Giriş yapılmış bir GİB sekmesi zaten açıksa YENİ SEKME AÇILMAZ (yeniden giriş gerekmez);
 *    açık değilse portal bir kez açılır;
 *  - portalda oluşan sonucu (ETTN, belge no) sayfaya iletir; sayfa kaydettiğini bildirince sonucu siler.
 * Sayfa ile yalnız metin (JSON) alışverişi yapar; panelin oturum çerezine ve başka verisine dokunmaz.
 */
(function () {
  'use strict';
  // Yalnız gerçek panel (manifest de yalnız bu adreste çalıştırır); başka/sahte sayfadan paket alınmaz
  if (location.origin !== 'https://alluluhome.com' || !location.pathname.startsWith('/yonetim/finans/faturalar')) return;
  const depo = chrome.storage.local;
  document.documentElement.dataset.alluluGibEklenti = chrome.runtime.getManifest().version;
  const PORTAL = /^https:\/\/earsivportal(test)?\.efatura\.gov\.tr\//;
  const SINYAL_MS = 40000;

  const paketGecerli = (p) => p && p.surum === 1 && p.kaynak === 'alluluhome' && p.anahtar && p.fatura;

  /** Sunucuya sor: onay hâlâ geçerli mi, başka sekme/cihazdan gönderildi mi (kayıt sunucuda tutulur) */
  async function baslat(paket, zorla) {
    const govde = new URLSearchParams({ eylem: 'gib-baslat', anahtar: paket.anahtar, ozet: paket.ozet });
    if (zorla) govde.set('zorla', 'on');
    try {
      const y = await fetch(location.pathname, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: govde.toString() });
      return await y.json();
    } catch { return { tamam: false, neden: 'Panel sunucusuna ulaşılamadı; sayfayı yenileyip tekrar deneyin.' }; }
  }

  /** Giriş yapılmış portal sekmesi yakın zamanda "buradayım" dediyse yeni sekme açılmaz */
  async function portaliAc(adres) {
    if (!PORTAL.test(adres)) return 'yok';
    const test = /earsivportaltest/.test(adres);
    const { portalSekmesi } = await depo.get('portalSekmesi');
    if (portalSekmesi && !!portalSekmesi.test === test && Date.now() - Number(portalSekmesi.zaman || 0) < SINYAL_MS) return 'acik';
    window.open(adres, '_blank', 'noopener');
    return 'acildi';
  }

  async function kuyruga(paketler, test) {
    const { bekleyen = {} } = await depo.get('bekleyen');
    const simdi = new Date().toISOString();
    for (const p of paketler) bekleyen[test ? 'test:' + p.anahtar : p.anahtar] = { ...p, test, kuyrukTarihi: simdi };
    await depo.set({ bekleyen });
  }

  document.addEventListener('click', async (e) => {
    const hedef = e.target instanceof Element ? e.target : null;
    const tek = hedef && hedef.closest('[data-gib-aktar]');
    const toplu = hedef && hedef.closest('[data-gib-toplu]');
    if (!tek && !toplu) return;
    e.preventDefault();
    const b = tek || toplu;
    const adres = b.getAttribute('data-gib-adres') || 'https://earsivportal.efatura.gov.tr/intragiris.html';
    if (!PORTAL.test(adres)) return;
    const test = new URL(adres).hostname === 'earsivportaltest.efatura.gov.tr';
    const kaynak = document.getElementById(b.getAttribute(tek ? 'data-gib-aktar' : 'data-gib-toplu') || '');
    let veri;
    try { veri = JSON.parse((kaynak && kaynak.textContent) || ''); } catch { veri = undefined; }
    const paketler = tek ? [veri] : Array.isArray(veri) ? veri : [];
    if (!paketler.length || !paketler.every(paketGecerli)) { alert('Aktarım paketi okunamadı. Sayfayı yenileyip tekrar deneyin.'); return; }
    if (b.disabled) return;
    b.disabled = true;
    try {
      const zorla = !!(tek && document.querySelector('[data-gib-zorla]:checked'));
      const kabul = []; const red = [];
      for (const p of paketler) {
        const k = test ? { tamam: true } : await baslat(p, zorla);
        if (k && k.tamam) kabul.push(p); else red.push({ siparisNo: p.siparisNo, neden: (k && k.neden) || 'Aktarım başlatılamadı.' });
      }
      if (!kabul.length) {
        alert(red.map((r) => (paketler.length > 1 ? `Sipariş ${r.siparisNo}: ` : '') + r.neden).join('\n'));
        return;
      }
      await kuyruga(kabul, test);
      const portal = await portaliAc(adres);
      document.dispatchEvent(new CustomEvent('allulu-gib-kuyrukta', { detail: JSON.stringify({ anahtarlar: kabul.map((p) => String(p.anahtar)), red, portal }) }));
    } finally {
      b.disabled = false;
    }
  });

  async function ilet() {
    const { sonuclar = {} } = await depo.get('sonuclar');
    if (Object.keys(sonuclar).length) document.dispatchEvent(new CustomEvent('allulu-gib-sonuclar', { detail: JSON.stringify(sonuclar) }));
  }
  document.addEventListener('allulu-gib-islendi', async (e) => {
    const anahtarlar = String(e.detail || '').split('|').filter(Boolean);
    const { sonuclar = {} } = await depo.get('sonuclar');
    let degisti = false;
    for (const a of anahtarlar) if (sonuclar[a]) { delete sonuclar[a]; degisti = true; }
    if (degisti) await depo.set({ sonuclar });
  });
  document.addEventListener('allulu-gib-sonuc-iste', ilet);
  chrome.storage.onChanged.addListener((d) => { if (d.sonuclar) ilet(); });
  ilet();

  let belgeAktariliyor = false;
  async function arsiveAktar() {
    const hedef = document.querySelector('[data-gib-belge-koprusu]');
    if (!hedef || belgeAktariliyor) return;
    belgeAktariliyor = true;
    try {
      const { gibAktarimDosyasi: dosya, sonuclar = {} } = await depo.get(['gibAktarimDosyasi', 'sonuclar']);
      if (!dosya) return;
      if (Date.now() - dosya.zaman > 20 * 60000) { await depo.remove('gibAktarimDosyasi'); return; }
      if (typeof dosya.base64 !== 'string' || dosya.base64.length > 6 * 1024 * 1024) return;
      hedef.textContent = dosya.no + ' arşive aktarılıyor…';
      hedef.hidden = false;
      const xmlZip = Uint8Array.from(atob(dosya.base64), (b) => b.charCodeAt(0));
      const f = new FormData();
      f.set('eylem', 'gib-belge-asistan');
      f.set('ettn', dosya.ettn);
      f.set('no', dosya.no);
      const taslakSonucu = Object.values(sonuclar).find((x) => x.durum === 'taslak' && x.test === false && x.ettn?.toLowerCase() === dosya.ettn);
      if (taslakSonucu) {
        f.set('taslakAnahtar', taslakSonucu.anahtar);
        f.set('taslakOzet', taslakSonucu.ozet);
      }
      f.set('belge', new File([xmlZip], dosya.ad, { type: dosya.tur }));
      const r = await fetch(location.pathname, { method: 'POST', credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(45_000), body: f });
      const s = await r.json();
      const mesaj = typeof s.mesaj === 'string' ? s.mesaj : 'Arşiv yanıtı okunamadı.';
      hedef.textContent = dosya.no + ' · ' + mesaj;
      if ((r.ok && s.tamam) || r.status === 422) {
        const { gibAktarimDosyasi } = await depo.get('gibAktarimDosyasi');
        if (gibAktarimDosyasi?.id === dosya.id) await depo.remove('gibAktarimDosyasi');
        await depo.set({ gibAktarimSonucu: { mesaj: hedef.textContent, zaman: Date.now() } });
      }
    } catch {
      hedef.hidden = false;
      hedef.textContent = 'Belge şimdilik arşivlenemedi. Faturalar sekmesini yenileyin veya indirdiğiniz dosyayı ekleyin.';
    } finally { belgeAktariliyor = false; }
  }
  chrome.storage.onChanged.addListener((d) => { if (d.gibAktarimDosyasi?.newValue) arsiveAktar(); });
  arsiveAktar();
})();
