/* GİB indirmelerinin adlandırılması. Resmî XML, PDF ve HTML içeriğinin baytları korunur. */
(function (kok) {
  'use strict';
  const encode = new TextEncoder();
  const decode = new TextDecoder();
  const ZIP_LIMIT = 48 * 1024 * 1024;
  const YASAK_AD = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
  const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
  const xmlAlan = (e, k) => e && [...e.children].find((n) => n.localName === k);
  const deger = (e, k) => xmlAlan(e, k)?.textContent?.trim() || '';
  function temiz(s, n) {
    const d = Array.from(String(s ?? '').normalize('NFC')
      .replace(/[^\p{L}\p{N}+,.-]+/gu, '_')
      .replace(/^[._-]+|[._-]+$/g, ''))
      .slice(0, n).join('').replace(/[._-]+$/g, '');
    return YASAK_AD.test(d) ? '_' + d : d;
  }
  const KANAL = { web: 'Web', trendyol: 'Trendyol', hepsiburada: 'Hepsiburada' };

  function ublBilgisi(veri, belge) {
    const xml = decode.decode(veri);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return undefined;
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) return undefined;
    const e = doc.documentElement;
    if (!e || e.localName !== 'Invoice' || deger(e, 'ID').toUpperCase() !== belge.no || deger(e, 'UUID').toLowerCase() !== belge.ettn) return undefined;
    const aliciKapsam = xmlAlan(e, 'AccountingCustomerParty');
    const alici = xmlAlan(aliciKapsam, 'Party') || aliciKapsam;
    const kisi = xmlAlan(alici, 'Person');
    const ad = [deger(kisi, 'FirstName'), deger(kisi, 'FamilyName')].filter(Boolean).join(' ')
      || deger(xmlAlan(alici, 'PartyLegalEntity'), 'RegistrationName')
      || deger(xmlAlan(alici, 'PartyName'), 'Name')
      || [deger(alici, 'FirstName'), deger(alici, 'FamilyName')].filter(Boolean).join(' ');
    const tutar = xmlAlan(xmlAlan(e, 'LegalMonetaryTotal'), 'PayableAmount');
    const ham = tutar?.textContent?.trim() ?? '';
    const para = tutar?.getAttribute('currencyID') || deger(e, 'DocumentCurrencyCode') || '';
    const toplam = /^(?:TRY|TL)$/i.test(para) && /^\d{1,12}(?:\.\d{1,2})?$/.test(ham) ? Math.round(Number(ham) * 100) : undefined;
    const notlar = [...e.children].filter((x) => x.localName === 'Note').map((x) => x.textContent).join(' ');
    const bulunan = [
      /\btrendyol(?:\.com\b|\s+sipari[şs])/iu.test(notlar) && KANAL.trendyol,
      /\bhepsiburada(?:\.com\b|\s+sipari[şs])/iu.test(notlar) && KANAL.hepsiburada,
      /\balluluhome\.com\b|\bweb\s+sipari[şs]/iu.test(notlar) && KANAL.web,
    ].filter(Boolean);
    return { alici: ad, toplam, kanal: bulunan.length === 1 ? bulunan[0] : undefined };
  }

  async function zipIcerigi(veri) {
    const v = view(veri);
    let son = veri.length - 22;
    const alt = Math.max(0, son - 65535);
    for (; son >= alt; son--) {
      if (v.getUint32(son, true) === 0x06054b50 && son + 22 + v.getUint16(son + 20, true) === veri.length) break;
    }
    if (son < alt || v.getUint16(son + 4, true) || v.getUint16(son + 6, true)) throw new Error('ZIP dizini okunamadı.');
    const adet = v.getUint16(son + 10, true);
    let i = v.getUint32(son + 16, true);
    let toplam = 0;
    const dosyalar = [];
    if (adet > 200 || i + v.getUint32(son + 12, true) !== son) throw new Error('ZIP dizini geçersiz.');
    for (let n = 0; n < adet; n++) {
      if (i + 46 > son || v.getUint32(i, true) !== 0x02014b50) throw new Error('ZIP girdisi geçersiz.');
      const bayrak = v.getUint16(i + 8, true);
      const yontem = v.getUint16(i + 10, true);
      const crc = v.getUint32(i + 16, true);
      const sikisik = v.getUint32(i + 20, true);
      const boyut = v.getUint32(i + 24, true);
      const adBoyut = v.getUint16(i + 28, true);
      const ofset = v.getUint32(i + 42, true);
      const sonraki = i + 46 + adBoyut + v.getUint16(i + 30, true) + v.getUint16(i + 32, true);
      if (sonraki > son) throw new Error('ZIP dosya adı geçersiz.');
      const kaynakAd = decode.decode(veri.subarray(i + 46, i + 46 + adBoyut));
      i = sonraki;
      const hamUzanti = /\.(xml|pdf|html?)$/i.exec(kaynakAd)?.[1].toLowerCase();
      if (!hamUzanti) continue;
      const uzanti = hamUzanti === 'htm' ? 'html' : hamUzanti;
      if ((bayrak & 1) || ![0, 8].includes(yontem) || ofset + 30 > son || v.getUint32(ofset, true) !== 0x04034b50) {
        throw new Error('ZIP biçimi desteklenmiyor.');
      }
      const bas = ofset + 30 + v.getUint16(ofset + 26, true) + v.getUint16(ofset + 28, true);
      toplam += boyut;
      if (bas + sikisik > son || toplam > ZIP_LIMIT) throw new Error('ZIP belge sınırını aşıyor.');
      const ham = veri.subarray(bas, bas + sikisik);
      let icerik = ham;
      if (yontem === 8) {
        const okuyucu = new Blob([ham]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        const acilan = new Uint8Array(boyut);
        let konum = 0;
        try {
          for (;;) {
            const { value, done } = await okuyucu.read();
            if (done) break;
            if (konum + value.length > boyut) { await okuyucu.cancel(); throw new Error('ZIP belge boyutu geçersiz.'); }
            acilan.set(value, konum);
            konum += value.length;
          }
        } finally {
          okuyucu.releaseLock();
        }
        icerik = acilan.subarray(0, konum);
      }
      if (icerik.length !== boyut) throw new Error('ZIP belge boyutu tutmadı.');
      if (crc32(icerik) !== crc) throw new Error('ZIP belge sağlaması tutmadı.');
      dosyalar.push({ kaynakAd, uzanti, veri: icerik });
    }
    return dosyalar;
  }

  function ekDosyaUyuyor(d, belge) {
    const kokAd = String(d.kaynakAd || '').split(/[\\/]/).pop().replace(/\.[^.]+$/, '').toLowerCase();
    const adUyuyor = kokAd === belge.ettn || kokAd === belge.no.toLowerCase();
    if (d.uzanti === 'pdf') {
      return adUyuyor && d.veri.length >= 5 && decode.decode(d.veri.subarray(0, 5)) === '%PDF-';
    }
    if (d.uzanti === 'html') {
      if (adUyuyor) return true;
      const metin = decode.decode(d.veri);
      return metin.includes(belge.no) || metin.toLowerCase().includes(belge.ettn);
    }
    return false;
  }

  async function belgeninDosyalari(indirilen, belge, kayit, aliciDahil) {
    let icerik;
    if (indirilen.uzanti === 'zip') {
      try { icerik = await zipIcerigi(indirilen.veri); } catch { /* Orijinal ZIP yine indirilebilir. */ }
    } else icerik = [indirilen];

    const xmller = icerik?.filter((d) => d.uzanti === 'xml') ?? [];
    const pdfler = icerik?.filter((d) => d.uzanti === 'pdf') ?? [];
    const htmller = icerik?.filter((d) => d.uzanti === 'html') ?? [];
    const okuma = xmller.length === 1 ? ublBilgisi(xmller[0].veri, belge) : undefined;
    const eklerGecerli = !indirilen || indirilen.uzanti !== 'zip'
      || (!!icerik && xmller.length === 1 && !!okuma && pdfler.length <= 1 && htmller.length <= 1
        && [...pdfler, ...htmller].every((d) => ekDosyaUyuyor(d, belge)));
    const uyumsuz = (xmller.length > 0 && !okuma) || !eklerGecerli;

    if (uyumsuz) {
      return { ad: belge.no, eksik: true, asliKopya: true, dosyalar: [indirilen] };
    }

    const alici = okuma?.alici || belge.alici || kayit?.alici;
    const kanal = okuma?.kanal || KANAL[kayit?.kanal];
    const toplam = okuma ? okuma.toplam : kayit?.toplam;
    const tutar = Number.isSafeInteger(toplam) ? (toplam / 100).toFixed(2).replace('.', ',') + '_TL' : '';
    const temizAlici = temiz(alici, 64);
    const eksik = (aliciDahil && !temizAlici) || !kanal || !tutar;
    const ad = [
      aliciDahil ? (temizAlici || 'Alıcı_belirsiz') : '',
      kanal || 'Kanal_belirsiz',
      tutar || 'Tutar_belirsiz',
      eksik ? belge.no : '',
    ].filter(Boolean).join('_');
    const dosyalar = okuma && icerik?.length ? icerik.map(({ uzanti, veri }) => ({ uzanti, veri })) : [indirilen];
    return { ad, eksik, asliKopya: dosyalar[0] === indirilen && indirilen.uzanti === 'zip', dosyalar };
  }

  const crcTablo = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
    return n >>> 0;
  });
  function crc32(veri) {
    let c = 0xffffffff;
    for (const b of veri) c = crcTablo[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  /** Küçük başlıklar ve özgün belge baytlarından UTF-8 adlı bir ZIP üretir. */
  function zipOlustur(dosyalar) {
    const girdiler = [];
    const dizin = [];
    let konum = 0;
    let dizinBoyu = 0;
    for (const { ad, veri } of dosyalar) {
      const isim = encode.encode(ad);
      const crc = crc32(veri);
      const baslik = new Uint8Array(30 + isim.length);
      const b = view(baslik);
      b.setUint32(0, 0x04034b50, true);
      b.setUint16(4, 20, true);
      b.setUint16(6, 0x800, true);
      b.setUint16(12, 0x21, true);
      b.setUint32(14, crc, true);
      b.setUint32(18, veri.length, true);
      b.setUint32(22, veri.length, true);
      b.setUint16(26, isim.length, true);
      baslik.set(isim, 30);
      const satir = new Uint8Array(46 + isim.length);
      const d = view(satir);
      d.setUint32(0, 0x02014b50, true);
      d.setUint16(4, 20, true);
      d.setUint16(6, 20, true);
      d.setUint16(8, 0x800, true);
      d.setUint16(14, 0x21, true);
      d.setUint32(16, crc, true);
      d.setUint32(20, veri.length, true);
      d.setUint32(24, veri.length, true);
      d.setUint16(28, isim.length, true);
      d.setUint32(42, konum, true);
      satir.set(isim, 46);
      girdiler.push(baslik, veri);
      dizin.push(satir);
      konum += baslik.length + veri.length;
      dizinBoyu += satir.length;
    }
    const son = new Uint8Array(22);
    const v = view(son);
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, dosyalar.length, true);
    v.setUint16(10, dosyalar.length, true);
    v.setUint32(12, dizinBoyu, true);
    v.setUint32(16, konum, true);
    return new Blob([...girdiler, ...dizin, son], { type: 'application/zip' });
  }

  function adlandir(bilgi, belge, kullanilan) {
    let kokAd = bilgi.ad;
    if (bilgi.dosyalar.some((x) => kullanilan.has(kokAd + '.' + x.uzanti))) kokAd += '_' + belge.no;
    return bilgi.dosyalar.map((x, i) => {
      let ad = kokAd + '.' + x.uzanti;
      if (kullanilan.has(ad)) ad = kokAd + '_' + (i + 1) + '.' + x.uzanti;
      kullanilan.add(ad);
      return { ad, veri: x.veri };
    });
  }

  const api = { temiz, ublBilgisi, zipIcerigi, belgeninDosyalari, zipOlustur, adlandir, crc32 };
  kok.AlluluGibDosya = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
