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

  const GUN = 86_400_000;
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

  function tarihMs(tarih) {
    const ms = Date.parse(tarih + 'T09:00:00.000Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tarih) || !Number.isFinite(ms) || iso(ms) !== tarih) {
      throw new GibHatasi('Geçerli bir arama tarihi seçin.');
    }
    return ms;
  }

  function sonYediGun(bitis) {
    return iso(tarihMs(bitis) - 6 * GUN);
  }

  /** Tarih aralığı GİB'in yedi günlük sorgularına bölünür. Her ETTN aralıkta bir kez gösterilir. */
  async function imzaliBelgeler(c, baslangic, bitis, ilerleme = () => {}) {
    if (!c.token) throw new GibHatasi('Önce GİB portalına giriş yapın.');
    const bas = tarihMs(baslangic);
    const son = tarihMs(bitis);
    if (bas > son) throw new GibHatasi('Başlangıç tarihi bitiş tarihinden sonra olamaz.');
    const kimlikler = new Map();
    const taslaklar = new Set();
    for (let gun = bas; gun <= son; gun += 7 * GUN) {
      const bitisGun = Math.min(gun + 6 * GUN, son);
      ilerleme(iso(gun), iso(bitisGun));
      const data = await gonder(c, 'EARSIV_PORTAL_TASLAKLARI_GETIR', 'RG_TASLAKLAR', {
        baslangic: trTarih(new Date(gun)), bitis: trTarih(new Date(bitisGun)), hangiTip: c.test ? 'Buyuk' : '5000/30000',
      });
      if (!Array.isArray(data) || data.some((b) => !b || typeof b.onayDurumu !== 'string')) {
        throw new GibHatasi('Portalın belge durumu okunamadı. Düzenlenen Belgeler ekranından kontrol edin.');
      }
      for (const b of data) {
        const durum = b.onayDurumu.trim().normalize('NFC').toLocaleLowerCase('tr-TR');
        const ettn = String(b.ettn || '').toLowerCase();
        const no = String(b.belgeNumarasi || '').toUpperCase();
        if (durum === 'onaylanmadı') taslaklar.add(ettn || no || Symbol());
        if (durum !== 'onaylandı') continue;
        if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(ettn) || !/^[A-Z0-9]{3}20\d{11}$/.test(no)) {
          throw new GibHatasi('Onaylı belgenin numarası veya ETTN bilgisi okunamadı. Portal listesini kontrol edin.');
        }
        const onceki = kimlikler.get(ettn);
        if (onceki && onceki.no !== no) throw new GibHatasi('Portal listesinde çelişkili belge kimliği var.');
        kimlikler.set(ettn, { ettn, no, alici: metinDegeri(b.aliciUnvanAdSoyad), tarih: metinDegeri(b.belgeTarihi ?? b.duzenlenmeTarihi) });
      }
    }
    return { imzaBekleyen: [...taslaklar].filter((x) => !kimlikler.has(x)).length, belgeler: [...kimlikler.values()].sort((a, b) => b.no.localeCompare(a.no)) };
  }
  const metinDegeri = (v) => typeof v === 'string' ? v.trim() : '';
  /**
   * Gerçek portal (04.12.2026'da görüldü): "Göster" düğmesi EARSIV_PORTAL_FATURA_GOSTER (sayfa RG_BASITTASLAKLAR, jp {ettn, onayDurumu})
   * çağırır ve faturanın HTML'ini döner. Değerler HTML'deki QR verisinden (avkntckn, odenecek, hesaplanankdv(..), kdvmatrah(..)),
   * "Sipariş No" hücresinden ve satır tablosundan okunur. Yanıt HTML değilse eski EARSIV_PORTAL_FATURA_GETIR denenir.
   */
  function gosterOku(html) {
    const al = (re) => { const m = re.exec(html); return m ? m[1].replace(/&nbsp;/g, ' ').trim() : undefined; };
    const qrHam = al(/id="qrvalue"[^>]*>([\s\S]*?)<\/div>/);
    let qr = {};
    if (qrHam) { try { qr = JSON.parse(qrHam); } catch (e) { qr = {}; } }
    const topla = (on) => { let t; for (const [k, v] of Object.entries(qr)) if (k.startsWith(on)) t = (t || 0) + Number(v); return t; };
    const satirlar = [...html.matchAll(/<td class="lineTableTd">&nbsp;(\d+)<\/td>/g)];
    return {
      vknTckn: qr.avkntckn != null ? String(qr.avkntckn).trim() : undefined,
      siparisNumarasi: al(/Sipari\S* No:<\/span><\/td><td[^>]*>([^<]+)</),
      odenecekTutar: qr.odenecek != null ? qr.odenecek : qr.vergidahil,
      hesaplanankdv: topla('hesaplanankdv('), matrah: topla('kdvmatrah('),
      malHizmetTable: satirlar.length ? satirlar.map(() => ({})) : undefined,
    };
  }
  async function ayrinti(c, ettn) {
    let g;
    try { g = await gonder(c, 'EARSIV_PORTAL_FATURA_GOSTER', 'RG_BASITTASLAKLAR', { ettn, onayDurumu: 'Onaylanmadı' }); } catch (e) { g = undefined; }
    if (typeof g === 'string' && /lineTable|qrvalue/.test(g)) return gosterOku(g);
    return gonder(c, 'EARSIV_PORTAL_FATURA_GETIR', 'RG_TASLAKLAR', { ettn });
  }

  const silinmis = (b) => /silin/i.test(String(b.onayDurumu || ''));
  const ayniAlici = (b, vkn) => String(b.aliciVknTckn || '') === String(vkn);
  const paketAdi = (p) => { const f = p.fatura || {}; return harf(f.aliciUnvan || `${f.aliciAdi || ''} ${f.aliciSoyadi || ''}`); };

  /**
   * Aynı sipariş için portalda (silinmemiş) belge var mı? Yalnız aynı alıcının belgelerine bakılır.
   * Bireysel alıcıların hepsi 11111111111 olduğundan liste ad-soyad veriyorsa yalnız adı aynı (ya da adsız) belgeler açılır;
   * böylece toplu aktarımda her sipariş için onlarca belge okunmaz ve 40 sınırı yüzünden eski bir belge gözden kaçmaz.
   */
  async function mevcutBelge(c, paket, liste) {
    let adaylar = liste.filter((b) => !silinmis(b) && ayniAlici(b, paket.vknTckn));
    if (adaylar.some((b) => typeof b.aliciUnvanAdSoyad === 'string' && b.aliciUnvanAdSoyad.trim())) {
      const ad = paketAdi(paket);
      adaylar = adaylar.filter((b) => { const x = harf(b.aliciUnvanAdSoyad); return !x || x === ad; });
    }
    adaylar = adaylar.slice(0, 40);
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

    // ETTN (faturaUuid) gönderilmez: GİB verir. 0.3.x boş anahtar gönderiyordu; portal taslağı oluşturuyor ama "Düzenle" açılmıyordu.
    const jp = Object.assign({}, paket.fatura, { belgeNumarasi: '', faturaTarihi: trTarih(simdi), saat: trSaat(simdi) });
    delete jp.faturaUuid;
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
    if (yeni.length !== 1) return { durum: 'belirsiz', mesaj: `GİB "oluşturuldu" dedi ama yeni taslak tek anlamlı bulunamadı (${yeni.length} aday). Portalda "Düzenlenen Belgeler"e bakın; tekrar aktarmayın.` };

    // QA-04: oluşan taslak portaldan GERİ OKUNUR ve paketle karşılaştırılır; eksik/farklı alan varsa başarı denmez (imzalanmamalı)
    const t = yeni[0];
    const oku = async () => { try { return await ayrinti(c, t.ettn); } catch (e) { return undefined; } };
    let k = dogrula(paket, await oku());
    // 07.12: oluşturmanın hemen ardından portal taslağı eksik hesaplanmış gösterebiliyor (GIB…061: ilk okumada KDV 0,00, portalda
    // 2.173,54). Fark ya da okunamayan alan varsa birkaç saniye bekleyip iki kez daha okunur; ancak hâlâ farklıysa "belirsiz" denir.
    for (let deneme = 0; deneme < 2 && (k.farklar.length || k.okunamayan.length); deneme++) {
      await (c.bekle || ((ms) => new Promise((ok) => setTimeout(ok, ms))))(3000);
      k = dogrula(paket, await oku());
    }
    if (k.okunamayan.length) {
      return { durum: 'belirsiz', ettn: t.ettn, belgeNo: t.belgeNumarasi, dogrulama: k,
        mesaj: `Taslak oluştu (${t.belgeNumarasi || t.ettn}) ama portaldan şu alanlar okunamadı: ${k.okunamayan.join(', ')}. İmzalamadan önce portalda taslağı açıp panelle karşılaştırın.` };
    }
    if (k.farklar.length) {
      return { durum: 'belirsiz', ettn: t.ettn, belgeNo: t.belgeNumarasi, dogrulama: k,
        mesaj: `Taslak oluştu (${t.belgeNumarasi || t.ettn}) ama portaldaki değerler panelle AYNI DEĞİL: ${k.farklar.join('; ')}. İMZALAMAYIN; portalda bu taslağı silin ve panelde "taslak yok / sildim" kaydedip yeniden aktarın.` };
    }
    return { durum: 'taslak', ettn: t.ettn, belgeNo: t.belgeNumarasi, dogrulama: k,
      mesaj: `Taslak oluşturuldu ve portaldan geri okunarak doğrulandı (${k.tutan.join(', ')}). Portalda "Düzenlenen Belgeler"den kontrol edip imzalayın.` };
  }

  /** Portal tutarı: sayı, "2700.00" ya da "2.700,00" */
  function tutarOku(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
    let s = String(v == null ? '' : v).trim().replace(/\s|TL/gi, '');
    if (!s) return undefined;
    if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
    else if (s.includes(',')) s = s.replace(',', '.');
    const n = Number(s);
    return Number.isFinite(n) ? n : undefined;
  }
  const harf = (s) => String(s == null ? '' : s).trim().replace(/\s+/g, ' ').toLocaleUpperCase('tr-TR');

  /**
   * Portaldan okunan taslak (EARSIV_PORTAL_FATURA_GETIR) ile aktarılan paketin karşılaştırması.
   * Zorunlu: alıcı VKN/TCKN, sipariş no, ödenecek tutar, satır sayısı. Varsa: KDV toplamı, matrah, alıcı adı/unvanı.
   */
  function dogrula(paket, d) {
    const f = paket.fatura || {};
    const sonuc = { tutan: [], farklar: [], okunamayan: [] };
    if (!d || typeof d !== 'object') { sonuc.okunamayan.push('taslak ayrıntısı'); return sonuc; }
    const vkn = d.vknTckn != null ? String(d.vknTckn) : d.aliciVknTckn != null ? String(d.aliciVknTckn) : '';
    if (!vkn) sonuc.okunamayan.push('alıcı VKN/TCKN');
    else if (vkn !== String(paket.vknTckn)) sonuc.farklar.push(`alıcı kimlik no farklı (${vkn.slice(0, 2)}… ≠ ${String(paket.vknTckn).slice(0, 2)}…)`);
    else sonuc.tutan.push('alıcı kimlik no');

    const sip = String(d.siparisNumarasi || '');
    if (!sip && !d.not) sonuc.okunamayan.push('sipariş no');
    else if (sip !== paket.siparisNo && !String(d.not || '').includes(paket.siparisNo)) sonuc.farklar.push('sipariş no farklı');
    else sonuc.tutan.push('sipariş no');

    const odenecek = tutarOku(d.odenecekTutar != null ? d.odenecekTutar : d.vergilerDahilToplamTutar);
    const beklenen = Math.round(Number(paket.toplam)) / 100;
    if (odenecek === undefined) sonuc.okunamayan.push('ödenecek tutar');
    else if (Math.abs(odenecek - beklenen) > 0.005) sonuc.farklar.push(`toplam ${odenecek.toFixed(2)} TL ≠ ${beklenen.toFixed(2)} TL`);
    else sonuc.tutan.push('toplam');

    const satir = Array.isArray(d.malHizmetTable) ? d.malHizmetTable.length : undefined;
    const beklenenSatir = Array.isArray(f.malHizmetTable) ? f.malHizmetTable.length : undefined;
    if (satir === undefined) sonuc.okunamayan.push('satırlar');
    else if (satir !== beklenenSatir) sonuc.farklar.push(`satır sayısı ${satir} ≠ ${beklenenSatir}`);
    else sonuc.tutan.push('satır sayısı');

    for (const [alan, ad] of [['hesaplanankdv', 'KDV'], ['matrah', 'matrah']]) {
      const p = tutarOku(d[alan]); const b = tutarOku(f[alan]);
      if (p === undefined || b === undefined) continue;
      if (Math.abs(p - b) > 0.005) sonuc.farklar.push(`${ad} ${p.toFixed(2)} ≠ ${b.toFixed(2)}`);
      else sonuc.tutan.push(ad);
    }
    const adPortal = harf(d.aliciUnvan || `${d.aliciAdi || ''} ${d.aliciSoyadi || ''}`);
    const adPaket = harf(f.aliciUnvan || `${f.aliciAdi || ''} ${f.aliciSoyadi || ''}`);
    if (adPortal && adPaket) {
      if (adPortal !== adPaket) sonuc.farklar.push('alıcı adı farklı');
      else sonuc.tutan.push('alıcı adı');
    }
    return sonuc;
  }

  /**
   * Toplu aktarım: paketler SIRAYLA aktarılır (aynı anda değil). Her sonuç `kaydet` ile hemen saklanır.
   * "taslak" ve "mevcut" sonrası devam edilir; "belirsiz" ya da hata çıkınca DURULUR (kullanıcı portalda bakmadan devam edilmez).
   */
  async function aktarToplu(paketler, c, s = {}) {
    const bekle = s.bekle || ((ms) => new Promise((ok) => setTimeout(ok, ms)));
    const sonuclar = [];
    for (let i = 0; i < paketler.length; i++) {
      const p = paketler[i];
      if (s.ilerleme) await s.ilerleme(i, paketler.length, p);
      let r;
      try { r = await aktar(p, c); } catch (e) { r = { durum: 'hata', mesaj: (e && e.message) || 'Aktarım başarısız.' }; }
      sonuclar.push({ anahtar: p.anahtar, siparisNo: p.siparisNo, ...r });
      if (s.kaydet) await s.kaydet(p, r);
      if (r.durum !== 'taslak' && r.durum !== 'mevcut') return { sonuclar, durdu: true, kalan: paketler.length - i - 1 };
      if (i < paketler.length - 1) await bekle(s.araMs ?? 1200);
    }
    return { sonuclar, durdu: false, kalan: 0 };
  }

  /** Portalın İndir işlemi. Oturum belirteci yalnız aynı GİB kökenindeki istekte kullanılır. */
  async function onayliBelgeyiIndir(c, belge) {
    if (!c.token || !/^https:\/\/earsivportal(?:test)?\.efatura\.gov\.tr$/.test(c.kok)) {
      throw new GibHatasi('Önce GİB portalına giriş yapın.');
    }
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(belge?.ettn) || !/^[A-Z0-9]{3}20\d{11}$/.test(belge?.no)) {
      throw new GibHatasi('Onaylı fatura kimliği okunamadı.');
    }
    const sorgu = new URLSearchParams({
      token: c.token, ettn: belge.ettn, belgeTip: 'FATURA', onayDurumu: 'Onaylandı', cmd: 'EARSIV_PORTAL_BELGE_INDIR',
    });
    const sinir = 24 * 1024 * 1024;
    let y;
    try {
      y = await c.fetch(c.kok + '/earsiv-services/download?' + sorgu, {
        credentials: 'same-origin', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(25_000),
      });
    } catch { throw new GibHatasi('Belge alınamadı. Oturumunuzu ve GİB’in İndir düğmesini kontrol edin.'); }
    if (!y.ok || !y.body || Number(y.headers.get('content-length')) > sinir) throw new GibHatasi('Belge okunamadı veya indirme sınırını aşıyor. GİB’in İndir düğmesini kullanın.');
    const okuyucu = y.body.getReader();
    const parcalar = [];
    let boyut = 0;
    try {
      for (;;) {
        const { done, value } = await okuyucu.read();
        if (done) break;
        boyut += value.byteLength;
        if (boyut > sinir) { await okuyucu.cancel(); throw new GibHatasi('Belge indirme sınırını aşıyor.'); }
        parcalar.push(value);
      }
    } catch { throw new GibHatasi('Belge indirilemedi. GİB’in İndir düğmesini kullanın.'); }
    finally { okuyucu.releaseLock(); }
    const veri = new Uint8Array(boyut);
    let konum = 0;
    for (const p of parcalar) { veri.set(p, konum); konum += p.length; }
    const ilk = new TextDecoder().decode(veri.subarray(0, 768));
    if (veri[0] === 80 && veri[1] === 75 && veri[2] === 3 && veri[3] === 4) return { veri, tur: 'application/zip', uzanti: 'zip' };
    if (ilk.startsWith('%PDF-')) return { veri, tur: 'application/pdf', uzanti: 'pdf' };
    if (/^\s*(?:<\?xml[^>]*>\s*)?<(?:[\w-]+:)?Invoice\b/i.test(ilk)) return { veri, tur: 'application/xml', uzanti: 'xml' };
    throw new GibHatasi('Portal ZIP, PDF veya fatura XML’i döndürmedi. Oturumu kontrol edin.');
  }

  const api = { GibHatasi, trTarih, trSaat, govde, gonder, belgeler, mevcutBelge, aktar, aktarToplu, dogrula, tutarOku, sonYediGun, imzaliBelgeler, onayliBelgeyiIndir };
  kok.AlluluGib = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
