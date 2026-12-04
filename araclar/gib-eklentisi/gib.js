/*
 * GİB e-Arşiv Portalı sayfasında çalışan küçük panel: panelden gönderilen ONAYLI taslakları listeler, kullanıcı "Taslak oluştur"a
 * basınca çekirdeğin aktar() işlevini çalıştırır, sonucu saklar (panel sonra işler). Kendiliğinden hiçbir istek yapmaz.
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

  const kutu = document.createElement('div');
  kutu.id = 'allulu-gib-kutu';
  kutu.setAttribute('role', 'region');
  kutu.setAttribute('aria-label', 'Al Lulu Home fatura aktarımı');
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
    return b;
  };

  async function oku() { return depo.get(['bekleyen', 'sonuclar', 'kilit']); }

  async function ciz(mesaj, hata) {
    const { bekleyen = {}, sonuclar = {} } = await oku();
    const liste = Object.values(bekleyen);
    kutu.replaceChildren(el('strong', { textContent: 'Al Lulu Home · fatura aktarımı' + (test ? ' (TEST portalı)' : '') }));
    if (mesaj) {
      const m = el('p', { textContent: mesaj });
      m.style.cssText = `margin:8px 0;padding:8px 10px;border-radius:9px;background:${hata ? '#fdf1ef;color:#8f1f17' : '#f0f8f2;color:#1f5b35'}`;
      kutu.append(m);
    }
    if (!token) kutu.append(el('p', { textContent: 'Önce GİB portalına kendi kullanıcı adınızla giriş yapın. Giriş sonrası bu kutu aktarılmayı bekleyen taslakları gösterir.' }));
    if (!liste.length) {
      kutu.append(el('p', { textContent: Object.keys(sonuclar).length ? 'Sonuçlar panele dönünce işlenecek. Bekleyen taslak yok.' : 'Aktarılmayı bekleyen taslak yok. Panelde onaylı taslakta “GİB’e Aktar”a basın.' }));
      return;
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
      if (token) k.append(dugme('Portalda taslak oluştur', () => aktar(p.anahtar)));
      k.append(dugme('Listeden çıkar', async () => { const { bekleyen: b = {} } = await oku(); delete b[p.anahtar]; await depo.set({ bekleyen: b }); ciz('Listeden çıkarıldı; portala bir şey gönderilmedi.'); }, true));
      kutu.append(k);
    }
    kutu.append(el('p', { textContent: 'İmzalama (SMS onayı) portalda sizde kalır. Taslak oluştuktan sonra “Düzenlenen Belgeler”den kontrol edip imzalayın.' }));
  }

  async function aktar(anahtar) {
    const { bekleyen = {}, sonuclar = {}, kilit = {} } = await oku();
    const paket = bekleyen[anahtar];
    if (!paket) return ciz('Bu taslak artık listede değil.', true);
    if (!paket.kuyrukTarihi || Date.now() - Date.parse(paket.kuyrukTarihi) > PAKET_OMRU_MS) {
      delete bekleyen[anahtar];
      await depo.set({ bekleyen });
      return ciz('Bu aktarım paketi 2 saatten eski; onay arada değişmiş olabilir. Panelde taslağı açıp “GİB’e Aktar”a yeniden basın.', true);
    }
    if (kilit[anahtar] && Date.now() - kilit[anahtar] < KILIT_MS) return ciz('Bu sipariş başka bir sekmede aktarılıyor; bekleyin.', true);
    kilit[anahtar] = Date.now();
    await depo.set({ kilit });
    ciz('Aktarılıyor… Sayfayı kapatmayın.');
    try {
      const sonuc = await C.aktar(paket, { fetch: globalThis.fetch.bind(globalThis), kok: location.origin, token, test });
      sonuclar[anahtar] = { ...sonuc, anahtar, ozet: paket.ozet, siparisNo: paket.siparisNo, tarih: new Date().toISOString(), test };
      delete bekleyen[anahtar];
      await depo.set({ sonuclar, bekleyen });
      ciz(sonuc.mesaj, sonuc.durum === 'belirsiz');
    } catch (e) {
      ciz((e && e.message) || 'Aktarım başarısız.', true);
    } finally {
      const { kilit: k = {} } = await oku();
      delete k[anahtar];
      await depo.set({ kilit: k });
    }
  }

  ciz();
  if (globalThis.chrome && chrome.storage && chrome.storage.onChanged) chrome.storage.onChanged.addListener((d) => { if (d.bekleyen) ciz(); });
})();
