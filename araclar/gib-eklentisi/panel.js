/*
 * Al Lulu Home panelinde (Finans → Faturalar) çalışan köprü:
 *  - "GİB'e Aktar" düğmesine basılınca sayfadaki onaylı taslak paketini eklenti deposuna koyar ve GİB portalını yeni sekmede açar;
 *  - portalda oluşan sonucu (ETTN, belge no) sayfaya iletir; sayfa kaydettiğini bildirince sonucu siler.
 * Sayfa ile yalnız metin (JSON) alışverişi yapar; panelin oturum çerezine ve başka verisine dokunmaz.
 */
(function () {
  'use strict';
  // Yalnız gerçek panel (manifest de yalnız bu adreste çalıştırır); başka/sahte sayfadan paket alınmaz
  if (location.origin !== 'https://alluluhome.com' || !location.pathname.startsWith('/yonetim/finans/faturalar')) return;
  const depo = chrome.storage.local;
  document.documentElement.dataset.alluluGibEklenti = chrome.runtime.getManifest().version;

  document.addEventListener('click', async (e) => {
    const b = e.target instanceof Element ? e.target.closest('[data-gib-aktar]') : null;
    if (!b) return;
    e.preventDefault();
    const kaynak = document.getElementById(b.getAttribute('data-gib-aktar') || '');
    let paket;
    try { paket = JSON.parse((kaynak && kaynak.textContent) || ''); } catch { paket = undefined; }
    if (!paket || paket.surum !== 1 || paket.kaynak !== 'alluluhome' || !paket.anahtar || !paket.fatura) {
      alert('Aktarım paketi okunamadı. Sayfayı yenileyip tekrar deneyin.');
      return;
    }
    // Aktarımdan hemen önce sunucuya sor: onay hâlâ geçerli mi, başka sekme/cihazdan gönderildi mi (kayıt sunucuda tutulur)
    const govde = new URLSearchParams({ eylem: 'gib-baslat', anahtar: paket.anahtar, ozet: paket.ozet });
    const zorla = document.querySelector('[data-gib-zorla]');
    if (zorla && zorla.checked) govde.set('zorla', 'on');
    let kontrol;
    try {
      const y = await fetch(location.pathname, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: govde.toString() });
      kontrol = await y.json();
    } catch { kontrol = { tamam: false, neden: 'Panel sunucusuna ulaşılamadı; sayfayı yenileyip tekrar deneyin.' }; }
    if (!kontrol || !kontrol.tamam) { alert((kontrol && kontrol.neden) || 'Aktarım başlatılamadı.'); return; }
    const { bekleyen = {} } = await depo.get('bekleyen');
    paket.kuyrukTarihi = new Date().toISOString();
    bekleyen[paket.anahtar] = paket;
    await depo.set({ bekleyen });
    const adres = b.getAttribute('data-gib-adres') || 'https://earsivportal.efatura.gov.tr/intragiris.html';
    if (/^https:\/\/earsivportal(test)?\.efatura\.gov\.tr\//.test(adres)) window.open(adres, '_blank', 'noopener');
    document.dispatchEvent(new CustomEvent('allulu-gib-kuyrukta', { detail: String(paket.anahtar) }));
  });

  async function ilet() {
    const { sonuclar = {} } = await depo.get('sonuclar');
    if (Object.keys(sonuclar).length) document.dispatchEvent(new CustomEvent('allulu-gib-sonuclar', { detail: JSON.stringify(sonuclar) }));
  }
  document.addEventListener('allulu-gib-islendi', async (e) => {
    const anahtar = String(e.detail || '');
    const { sonuclar = {} } = await depo.get('sonuclar');
    if (sonuclar[anahtar]) { delete sonuclar[anahtar]; await depo.set({ sonuclar }); }
  });
  document.addEventListener('allulu-gib-sonuc-iste', ilet);
  chrome.storage.onChanged.addListener((d) => { if (d.sonuclar) ilet(); });
  ilet();
})();
