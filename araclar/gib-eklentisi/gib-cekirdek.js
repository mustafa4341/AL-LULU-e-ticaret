/*
 * Al Lulu Home — GİB e-Arşiv Portalı taslak aktarımı: çekirdek (tarayıcıdan bağımsız, node ile sınanır: tests/gib-aktarim.mjs).
 *
 * Kullanıcı GİB portalına KENDİSİ girer; bu kod yalnız açık oturumun (adres çubuğundaki token + tarayıcı çerezleri) içinden,
 * kullanıcının tıklamasıyla portalın kendi ekranının yaptığı istekleri yapar:
 *   1) Son 7 günün taslak/belgelerinde aynı sipariş için belge var mı? Varsa YENİSİ OLUŞTURULMAZ ("mevcut").
 *   2) Taslak oluştur (EARSIV_PORTAL_FATURA_OLUSTUR). ETTN'i GİB verir.
 *   3) Bugünün listesini yeniden çekip yeni taslağı (ETTN + belge no) tek anlamlı olarak bul. Bulamazsa "belirsiz":
 *      kullanıcı portalda bakmadan tekrar denenmez (çift fatura riski).
 * İmzalama (SMS onayı), giriş, şifre, CAPTCHA ya da başka bir güvenlik adımına dokunulmaz.
 */
(function (kok) {
  'use strict';

  class GibHatasi extends Error {}

  const TR = 'Europe/Istanbul';
  const parca = (d, o) => new Intl.DateTimeFormat('tr-TR', { timeZone: TR, ...o }).format(d);
  /** dd/MM/yyyy (portalın tarih biçimi) */
  const trTarih = (d) => `${parca(d, { day: '2-digit' })}/${parca(d, { month: '2-digit' })}/${parca(d, { year: 'numeric' })}`;
  /** HH:mm:ss */
  const trSaat = (d) => new Intl.DateTimeFormat('tr-TR', { timeZone: TR, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(d);

  const callid = () => (globalThis.crypto && globalThis.crypto.randomUUID ? globalThis.crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16); }));

  function govde(token, cmd, pageName, jp) {
    return new URLSearchParams({ callid: callid(), token, cmd, pageName, jp: JSON.stringify(jp ?? {}) }).toString();
  }

  /** Portal isteği. Yanıt JSON değilse (oturum düşmüş, giriş sayfası dönmüş) ya da hata içeriyorsa GibHatasi. */
  async function gonder(c, cmd, pageName, jp) {
    let y;
    try {
      y = await c.fetch(c.kok + '/earsiv-services/dispatch', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: govde(c.token, cmd, pageName, jp),
      });
    } catch (e) {
      throw new GibHatasi('GİB portalına ulaşılamadı. İnternet bağlantısını ve portal oturumunu kontrol edin.');
    }
    const metin = await y.text();
    let j;
    try { j = JSON.parse(metin); } catch { throw new GibHatasi('GİB yanıtı okunamadı; portal oturumu kapanmış olabilir. Portala yeniden girip tekrar deneyin.'); }
    if (j && j.error) {
      const m = Array.isArray(j.messages) ? j.messages.map((x) => x && x.text).filter(Boolean).join(' ') : '';
      throw new GibHatasi(m || 'GİB isteği reddetti.');
    }
    return j ? j.data : undefined;
  }

  /** Belge listesi (en fazla 7 günlük aralık — GİB sınırı) */
  async function belgeler(c, bas, son) {
    const data = await gonder(c, 'EARSIV_PORTAL_TASLAKLARI_GETIR', 'RG_TASLAKLAR', {
      baslangic: trTarih(bas), bitis: trTarih(son), hangiTip: c.test ? 'Buyuk' : '5000/30000',
    });
    return Array.isArray(data) ? data : [];
  }
  const ayrinti = (c, ettn) => gonder(c, 'EARSIV_PORTAL_FATURA_GETIR', 'RG_TASLAKLAR', { ettn });

  const silinmis = (b) => /silin/i.test(String(b.onayDurumu || ''));
  const ayniAlici = (b, vkn) => String(b.aliciVknTckn || '') === String(vkn);

  /** Aynı sipariş için portalda (silinmemiş) belge var mı? Yalnız aynı alıcının belgelerine bakılır; en fazla 25 ayrıntı okunur. */
  async function mevcutBelge(c, paket, liste) {
    const adaylar = liste.filter((b) => !silinmis(b) && ayniAlici(b, paket.vknTckn)).slice(0, 25);
    for (const b of adaylar) {
      const d = await ayrinti(c, b.ettn);
      const not = String((d && d.not) || '');
      if ((d && String(d.siparisNumarasi || '') === paket.siparisNo) || not.includes(paket.siparisNo)) return b;
    }
    return undefined;
  }

  /**
   * Paketi portala taslak olarak aktarır. Dönen durum: taslak (oluştu, tek anlamlı bulundu) · mevcut (zaten vardı, yenisi açılmadı)
   * · belirsiz (oluşturma yanıtı alındı ama yeni taslak tek anlamlı bulunamadı — portalda kontrol edin, tekrar denemeyin).
   * Hata (GibHatasi) fırlarsa portalda hiçbir şey oluşmamıştır ya da oluşup oluşmadığı bilinmiyorsa durum "belirsiz" döner.
   */
  async function aktar(paket, c) {
    if (!paket || paket.surum !== 1 || paket.kaynak !== 'alluluhome' || !paket.fatura) throw new GibHatasi('Aktarım paketi tanınmadı; paneli yenileyip yeniden gönderin.');
    if (!c.token) throw new GibHatasi('Önce GİB portalına giriş yapın (giriş sonrası adres çubuğunda "token" bulunur).');
    const simdi = c.simdi || new Date();
    const yediGunOnce = new Date(simdi.getTime() - 6 * 86400000);
    const onceki = await belgeler(c, yediGunOnce, simdi);
    const var_ = await mevcutBelge(c, paket, onceki);
    if (var_) return { durum: 'mevcut', ettn: var_.ettn, belgeNo: var_.belgeNumarasi, mesaj: `Bu sipariş için portalda zaten belge var (${var_.belgeNumarasi || var_.ettn}, ${var_.onayDurumu || ''}). Yeni taslak oluşturulmadı.` };

    const jp = Object.assign({}, paket.fatura, { faturaUuid: '', belgeNumarasi: '', faturaTarihi: trTarih(simdi), saat: trSaat(simdi) });
    let yanit;
    try {
      yanit = await gonder(c, 'EARSIV_PORTAL_FATURA_OLUSTUR', 'RG_BASITFATURA', jp);
    } catch (e) {
      if (e instanceof GibHatasi && /ulaşılamadı|okunamadı/.test(e.message)) {
        return { durum: 'belirsiz', mesaj: e.message + ' Taslağın oluşup oluşmadığı bilinmiyor: portalda "Düzenlenen Belgeler"e bakmadan tekrar aktarmayın.' };
      }
      throw e;
    }
    if (!String(yanit || '').includes('başarıyla')) throw new GibHatasi('GİB taslağı oluşturmadı: ' + String(yanit || 'yanıt boş').slice(0, 300));

    const onceEttn = new Set(onceki.map((b) => b.ettn));
    const sonraki = await belgeler(c, simdi, simdi);
    const yeni = sonraki.filter((b) => !onceEttn.has(b.ettn) && !silinmis(b) && ayniAlici(b, paket.vknTckn));
    if (yeni.length === 1) return { durum: 'taslak', ettn: yeni[0].ettn, belgeNo: yeni[0].belgeNumarasi, mesaj: 'Taslak oluşturuldu. Portalda "Düzenlenen Belgeler"den kontrol edip imzalayın.' };
    return { durum: 'belirsiz', mesaj: `GİB "oluşturuldu" dedi ama yeni taslak tek anlamlı bulunamadı (${yeni.length} aday). Portalda "Düzenlenen Belgeler"e bakın; tekrar aktarmayın.` };
  }

  const api = { GibHatasi, trTarih, trSaat, govde, gonder, belgeler, mevcutBelge, aktar };
  kok.AlluluGib = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
