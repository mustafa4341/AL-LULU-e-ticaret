/**
 * GİB'den indirilen resmî satış faturası belgesini (UBL-TR XML ya da portalın verdiği ZIP) okur, siparişle eşleştirir ve doğrular
 * (yarı otomatik faturalandırma — 04.12.2026).
 *
 * Kurallar:
 *  - İmza (XAdES / ds:Signature) bulunmayan belge kesinleşmiş fatura sayılmaz: imzalanmamış taslak "kesildi" diye kaydedilmez.
 *  - Belge yalnız tek anlamlı eşleşen siparişe yazılır; kullanıcı belirli bir siparişe yüklüyorsa belge o siparişe ait değilse reddedilir.
 *  - Alıcı kimliği, tutar ve KDV taslakla kuruşu kuruşuna (±1 kuruş) tutmalı; tutmuyorsa kaydedilmez.
 * Bu dosya saftır (veritabanına dokunmaz); tests/fatura-belge.mjs ile sınanır.
 */
import { inflateRawSync } from 'node:zlib';
import type { FaturaKaydi } from './finans';
import type { FaturaAdayi } from './faturaMerkezi';
import { GENEL_TCKN } from './faturaTaslak';
import { gecerliGun } from './finans';
import { crc32 } from './finansArsiv';

export type SatisBelgesi = {
  no?: string; ettn?: string; tarih?: string; profil?: string; tip?: string;
  saticiVkn?: string; aliciKimlik?: string; aliciAd?: string;
  siparisNo?: string; notlar: string[];
  matrah?: number; kdv?: number; toplam?: number;
  satirlar: { ad?: string; adet?: number; matrah?: number; kdv?: number; oran?: number }[];
  paraBirimi?: string;
  kalemSayisi?: number; kdvOranlari?: number[];
  /**
   * Belgede dolu bir imza alanı (SignatureValue) VAR mı. Bu, elektronik imzanın kriptografik doğrulaması DEĞİLDİR (sertifika zinciri,
   * özet ve XAdES kontrolü yapılmaz); yalnız imzalanmamış portal taslağının "kesilmiş fatura" diye kaydedilmesini engeller.
   */
  imzali: boolean;
};

/* ───── Küçük ZIP okuyucu: GİB portalının "İndir" çıktısı (XML + HTML) için; yalnız depolanmış/deflate kayıtlar ───── */
export function zipCoz(buf: Buffer, enFazla = 20, arsiv = false): { ad: string; veri: Buffer }[] {
  const sinir = 5 * 1024 * 1024;
  if (buf.length < 22) throw new Error('ZIP dosyası okunamadı.');
  const sonImza = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  let eocd = buf.lastIndexOf(sonImza, buf.length - 22);
  while (eocd >= 0 && eocd + 22 + buf.readUInt16LE(eocd + 20) !== buf.length) eocd = eocd ? buf.lastIndexOf(sonImza, eocd - 1) : -1;
  if (eocd < 0 || buf.readUInt32LE(eocd + 4) !== 0) throw new Error('ZIP dosyası okunamadı.');
  const adet = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const veriSonu = p;
  if (adet !== buf.readUInt16LE(eocd + 8) || adet > 100 || p + buf.readUInt32LE(eocd + 12) !== eocd) {
    throw new Error('ZIP dizini bozuk ya da çok fazla dosya içeriyor.');
  }
  const sonuc: { ad: string; veri: Buffer }[] = [];
  let acilan = 0;
  for (let i = 0; i < adet; i++) {
    if (p + 46 > eocd || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('ZIP dizini bozuk.');
    const bayrak = buf.readUInt16LE(p + 8);
    const yontem = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const unixTipi = (buf.readUInt32LE(p + 38) >>> 16) & 0xf000;
    const sikisik = buf.readUInt32LE(p + 20);
    const acik = buf.readUInt32LE(p + 24);
    const adUz = buf.readUInt16LE(p + 28), ekUz = buf.readUInt16LE(p + 30), yorumUz = buf.readUInt16LE(p + 32);
    const yerel = buf.readUInt32LE(p + 42);
    const ad = buf.subarray(p + 46, p + 46 + adUz).toString('utf8');
    p += 46 + adUz + ekUz + yorumUz;
    if (p > eocd || yerel + 30 > veriSonu || buf.readUInt32LE(yerel) !== 0x04034b50
      || buf.readUInt16LE(yerel + 8) !== yontem || (bayrak & 1) || (buf.readUInt16LE(yerel + 6) & 1)) throw new Error('ZIP kaydı bozuk ya da şifreli.');
    const veriBas = yerel + 30 + buf.readUInt16LE(yerel + 26) + buf.readUInt16LE(yerel + 28);
    if (veriBas + sikisik > veriSonu || ad !== buf.subarray(yerel + 30, yerel + 30 + buf.readUInt16LE(yerel + 26)).toString('utf8')) throw new Error('ZIP kaydı bozuk.');
    if (arsiv && (unixTipi === 0xa000 || /^(?:[\\/]|[a-z]:)|(^|[\\/])\.\.([\\/]|$)|[\x00-\x1f]/i.test(ad))) throw new Error('ZIP arşivinde güvensiz dosya adı var.');
    if (acik > sinir) {
      if (arsiv) throw new Error('ZIP kaydı izin verilen açık boyuttan büyük.');
      continue;
    }
    if (sonuc.length >= enFazla || acilan + acik > 2 * sinir) throw new Error('ZIP arşivi izin verilen açık boyuttan veya dosya sayısından büyük.');
    const ham = buf.subarray(veriBas, veriBas + sikisik);
    if (yontem !== 0 && yontem !== 8) throw new Error('ZIP sıkıştırma biçimi desteklenmiyor.');
    const veri = yontem === 0 ? Buffer.from(ham) : inflateRawSync(ham, { maxOutputLength: Math.max(acik, 1) });
    if (veri.length !== acik || (arsiv && crc32(veri) !== crc)) throw new Error('ZIP kaydının bütünlüğü doğrulanamadı.');
    acilan += veri.length;
    sonuc.push({ ad, veri });
  }
  if (p !== eocd) throw new Error('ZIP dizini bozuk.');
  return sonuc;
}

/** Yüklenen dosyadan XML metinleri: .xml doğrudan, .zip içindeki .xml'ler */
export function belgeXmlleri(ad: string, veri: Buffer): string[] {
  return belgeKaynaklari(ad, veri, false).xmller.map((x) => xmlMetni(x));
}

export function xmlMetni(veri: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(veri);
  } catch {
    throw new Error('XML UTF-8 olarak okunamadı. Orijinal GİB çıktısını yükleyin.');
  }
}

export function belgeKaynaklari(ad: string, veri: Buffer, arsiv = true): { xmller: Buffer[]; zip?: Buffer; pdfler?: { ad: string; veri: Buffer }[]; htmller?: { ad: string; veri: Buffer }[] } {
  if (veri.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    const kayitlar = zipCoz(veri, 20, arsiv);
    return { xmller: kayitlar.filter((x) => /\.xml$/i.test(x.ad)).map((x) => x.veri), zip: veri, pdfler: kayitlar.filter((x) => /\.pdf$/i.test(x.ad)),
      htmller: kayitlar.filter((x) => /\.html?$/i.test(x.ad)) };
  }
  const metin = xmlMetni(veri);
  if (!/^\s*</.test(metin)) throw new Error(`${ad}: XML ya da ZIP değil. GİB portalından “İndir” ile aldığınız dosyayı yükleyin (PDF’i ayrıca ekleyebilirsiniz).`);
  return { xmller: [veri] };
}

/**
 * Toplu GİB yüklemesi için XML, PDF veya ZIP dosyasını ayrıştırır (STAB-01 §5):
 * ZIP içindeki hem `.xml` hem `.pdf` dosyalarını tek geçişte çıkarır; tekil `.xml` veya `.pdf` dosyalarını da kabul eder.
 */
export function arsivDosyalariAyikla(ad: string, veri: Buffer): { xmller: string[]; pdfler: { ad: string; veri: Buffer }[] } {
  const zipMi = veri.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  if (zipMi) {
    const kayitlar = zipCoz(veri, 80);
    const xmller = kayitlar.filter((x) => /\.xml$/i.test(x.ad)).map((x) => x.veri.toString('utf8').replace(/^﻿/, ''));
    const pdfler = kayitlar.filter((x) => /\.pdf$/i.test(x.ad) && x.veri.subarray(0, 5).toString() === '%PDF-');
    return { xmller, pdfler };
  }
  if (/\.pdf$/i.test(ad) || veri.subarray(0, 5).toString() === '%PDF-') {
    if (veri.subarray(0, 5).toString() !== '%PDF-') throw new Error(`${ad}: geçerli bir PDF dosyası değil.`);
    return { xmller: [], pdfler: [{ ad, veri }] };
  }
  return { xmller: belgeXmlleri(ad, veri), pdfler: [] };
}

/* ───── UBL-TR satış faturası okuyucu (ad alanı önekleri isteğe bağlı) ───── */
/*
 * Düzenli ifadeler doğrusal kalsın diye (QA-04 GUV-REDOS-01: kapanmayan etiketlerle şişirilmiş 2 MB belge 20 sn kilitliyordu):
 *  - öznitelik taraması `[^<>]*` ile bir sonraki "<"de durur (XML'de öznitelik değeri çıplak "<" içeremez);
 *  - etiket araması, o etiketin SON kapanışına kadar olan parçada yapılır: kapanışı olmayan açılışlar baştan elenir.
 */
const kapanis = (ad: string, bayrak: string) => new RegExp(`</(?:[\\w-]+:)?${ad}\\s*>`, bayrak);
const etiket = (ad: string, bayrak = 'i') => new RegExp(`<(?:[\\w-]+:)?${ad}\\b[^<>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${ad}\\s*>`, bayrak);
/** `ad` etiketinin son kapanışının bittiği konum (yoksa -1) */
function sonKapanis(xml: string, ad: string): number {
  let son = -1;
  for (const m of xml.matchAll(kapanis(ad, 'gi'))) son = m.index! + m[0].length;
  return son;
}
const ilk = (xml: string | undefined, ad: string) => {
  if (!xml) return undefined;
  const son = sonKapanis(xml, ad);
  return son < 0 ? undefined : etiket(ad).exec(xml.slice(0, son))?.[1];
};
const tumu = (xml: string, ad: string) => {
  const son = sonKapanis(xml, ad);
  return son < 0 ? [] : [...xml.slice(0, son).matchAll(etiket(ad, 'gi'))].map((m) => m[1]!);
};
/** `ad` bloklarını (içerikleriyle) siler — doğrusal */
const blokSil = (xml: string, ad: string) => {
  const son = sonKapanis(xml, ad);
  return son < 0 ? xml : xml.slice(0, son).replace(new RegExp(`<(?:[\\w-]+:)?${ad}\\b[^<>]*>[\\s\\S]*?</(?:[\\w-]+:)?${ad}\\s*>`, 'gi'), '') + xml.slice(son);
};
const metin = (s?: string) => s?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").trim() || undefined;
const kurus = (s?: string) => { const n = Number(metin(s)); return Number.isFinite(n) ? Math.round(n * 100) : undefined; };
const kimlik = (parti?: string) => (parti ? [...parti.matchAll(/<(?:[\w-]+:)?ID\b[^<>]*?schemeID="(VKN|TCKN)"[^<>]*>([^<]+)</gi)].map((m) => m[2]!.trim())[0] : undefined);

export function satisBelgesiOku(xml: string): SatisBelgesi {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Belge güvenli değil (DOCTYPE/ENTITY içeriyor).');
  if (!/<(?:[\w-]+:)?Invoice\b/i.test(xml)) throw new Error('Dosya bir e-Fatura/e-Arşiv (UBL-TR) faturası değil.');
  const imzali = /<(?:[\w-]+:)?SignatureValue\b[^<>]*>[A-Za-z0-9+/=\s]{40,}</i.test(xml);
  const govde = ['UBLExtensions', 'Signature', 'AdditionalDocumentReference'].reduce(blokSil, xml);
  const satici = ilk(govde, 'AccountingSupplierParty');
  const alici = ilk(govde, 'AccountingCustomerParty');
  const aliciAd = metin(ilk(ilk(alici, 'PartyName'), 'Name'))
    ?? ([metin(ilk(alici, 'FirstName')), metin(ilk(alici, 'FamilyName'))].filter(Boolean).join(' ') || undefined);
  const toplamlar = ilk(govde, 'LegalMonetaryTotal');
  const satirBloklari = tumu(govde, 'InvoiceLine');
  const kdvOranlari = [...new Set(
    satirBloklari
      .flatMap((s) => tumu(s, 'Percent').map((p) => Number(metin(p))))
      .filter((n) => Number.isFinite(n) && n >= 0 && n <= 100),
  )];
  const satirsiz = blokSil(govde, 'InvoiceLine');
  const tarih = metin(ilk(govde, 'IssueDate'));
  const satirlar = satirBloklari.map((s) => {
    const item = ilk(s, 'Item');
    const vergi = ilk(s, 'TaxTotal');
    const adet = Number(metin(ilk(s, 'InvoicedQuantity')));
    const oran = Number(metin(ilk(vergi, 'Percent')));
    return { ad: metin(ilk(item, 'Name')) ?? metin(ilk(item, 'Description')), adet: Number.isFinite(adet) ? adet : undefined,
      matrah: kurus(ilk(s, 'LineExtensionAmount')), kdv: kurus(ilk(vergi, 'TaxAmount')), oran: Number.isFinite(oran) ? oran : undefined };
  });
  return {
    no: metin(ilk(govde, 'ID'))?.toUpperCase().slice(0, 40), ettn: metin(ilk(govde, 'UUID'))?.toLowerCase().slice(0, 40),
    tarih: tarih && gecerliGun(tarih) ? tarih : undefined,
    profil: metin(ilk(govde, 'ProfileID')), tip: metin(ilk(govde, 'InvoiceTypeCode')),
    saticiVkn: kimlik(satici), aliciKimlik: kimlik(alici), aliciAd: aliciAd?.slice(0, 200),
    siparisNo: metin(ilk(ilk(govde, 'OrderReference'), 'ID')),
    notlar: tumu(satirsiz, 'Note').map((x) => metin(x) ?? '').filter(Boolean).slice(0, 20),
    matrah: kurus(ilk(toplamlar, 'TaxExclusiveAmount')),
    kdv: kurus(ilk(ilk(satirsiz, 'TaxTotal'), 'TaxAmount')),
    toplam: kurus(ilk(toplamlar, 'PayableAmount')) ?? kurus(ilk(toplamlar, 'TaxInclusiveAmount')),
    imzali, satirlar, paraBirimi: metin(ilk(govde, 'DocumentCurrencyCode')),
    ...(satirBloklari.length ? { kalemSayisi: satirBloklari.length } : {}),
    ...(kdvOranlari.length ? { kdvOranlari } : {}),
  };
}

/** Kimlik numarasını son 4 hane dışında gizler (11111111111 genel numara olduğu için açık kalır) */
export const maskele = (k?: string) => (!k || k === GENEL_TCKN || k.length <= 4 ? k : '•'.repeat(k.length - 4) + k.slice(-4));
const aliciKimligi = (a: FaturaAdayi) => (a.alici.tip === 'kurumsal' ? (a.alici.vergiNo ?? '') : (a.alici.tckn || GENEL_TCKN));
const adSadeles = (s?: string) => (s ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleUpperCase('tr-TR');

/** Arşive bağlamak için GİB kimliği veya açık bir sipariş/paket referansı gerekir. */
export function belgeArsivHedefi(b: SatisBelgesi, adaylar: FaturaAdayi[], hedef?: FaturaAdayi): FaturaAdayi {
  const not = b.notlar.join(' ');
  const siparisler = [...new Set([b.siparisNo, ...[...not.matchAll(/(?:(Trendyol|Hepsiburada|alluluhome\.com|Web)\s+)?sipariş(?:i|\s*(?:no|numarası))?\s*:\s*([\p{L}\d_-]+)/giu)].map((m) => m[2])].filter(Boolean))];
  const kanalNotu = [...not.matchAll(/(Trendyol|Hepsiburada|alluluhome\.com|Web)\s+sipariş/giu)].map((m) => m[1]!.toLowerCase());
  const paketler = [...new Set([...not.matchAll(/paket\s*(?:no|numarası)\s*:\s*([\p{L}\d_-]+)/giu)].map((m) => m[1]))];
  const eslesir = (a: FaturaAdayi) => {
    const portal = a.taslak.kayit?.gib;
    const ettn = a.fatura?.ettn ?? (portal?.durum !== 'silindi' ? portal?.ettn : undefined);
    return ((!ettn || ettn.toLowerCase() === b.ettn) &&
      (!siparisler.length || siparisler.every((no) => no === a.siparisNo)) &&
      (!paketler.length || paketler.every((no) => no === a.paketNo)) &&
      (!kanalNotu.length || kanalNotu.every((k) => a.kanal === (k === 'alluluhome.com' ? 'web' : k))));
  };
  const kimlik = adaylar.filter((a) => (b.ettn && (a.fatura?.ettn?.toLowerCase() === b.ettn
    || (a.taslak.kayit?.gib?.durum !== 'silindi' && a.taslak.kayit?.gib?.ettn?.toLowerCase() === b.ettn))) ||
    (b.no && a.fatura?.no.toUpperCase() === b.no));
  if (kimlik.length > 1 || (kimlik[0] && !eslesir(kimlik[0]))) throw new Error('Belge kimliği sipariş veya paket bilgisiyle çelişiyor.');
  const kesinAdaylar = kimlik.length ? kimlik : siparisler.length || paketler.length ? adaylar.filter(eslesir) : [];
  if (hedef) {
    if (!eslesir(hedef) || (kimlik.length && kimlik[0]?.anahtar !== hedef.anahtar)) throw new Error('Belge bu sipariş veya pakete ait değil.');
    if (kesinAdaylar.length > 1 && !paketler.length) throw new Error('Belge birden fazla pakete uyuyor. GİB kimliğini veya paket referansını kontrol edin.');
    return hedef;
  }
  if (kesinAdaylar.length !== 1) throw new Error(kesinAdaylar.length ? 'Belgenin referansı birden fazla pakete uyuyor.' : 'Sipariş veya paket referansı bulunamadı. Doğru siparişin içinden yükleyin.');
  return kesinAdaylar[0]!;
}

/**
 * Arşiv hedefi: önce GİB kimliği ya da açık sipariş/paket referansı (belgeArsivHedefi). Referansı olmayan eski/elle kesilmiş
 * belgelerde, yalnız seçili sipariş yoksa, STAB-01 §5 eşleşmesi (ETTN/numara → sipariş no → alıcı + kuruşu kuruşuna tutar + tarih,
 * tek aday şartı) denenir. Birden fazla aday kalırsa bağlanmaz.
 */
export function belgeHedefiBul(b: SatisBelgesi, adaylar: FaturaAdayi[], hedef?: FaturaAdayi): FaturaAdayi {
  try {
    return belgeArsivHedefi(b, adaylar, hedef);
  } catch (e) {
    if (hedef || !(e instanceof Error) || !/referansı bulunamadı/.test(e.message)) throw e;
    const r = belgeEslestir(b, adaylar);
    if (!r.aday) throw new Error((b.no ? b.no + ': ' : '') + r.neden);
    return r.aday;
  }
}

export function belgeArsivKontrolu(b: SatisBelgesi, a: FaturaAdayi, saticiVkn?: string): string[] {
  const { engeller } = belgeDogrula(b, a, { saticiVkn });
  if (b.profil === 'EARSIVFATURA' && a.taslak.kontroller?.some((x) => x.kod === 'efatura-gerekli')) engeller.push('Bu alıcı için e-Fatura gerekiyor. Belge türünü kontrol edin.');
  if (b.paraBirimi && b.paraBirimi !== 'TRY') engeller.push('Belge para birimi siparişle aynı değil.');
  if (aliciKimligi(a) === GENEL_TCKN && adSadeles(b.aliciAd) !== adSadeles(a.alici.ad)) engeller.push('Belgedeki alıcının adı siparişle uyuşmuyor.');
  if (b.matrah !== undefined && Math.abs(b.matrah - a.toplam.matrah) > 1) engeller.push('Belgedeki matrah siparişle uyuşmuyor.');
  if (b.satirlar.length && b.satirlar.every((s) => s.ad && s.adet !== undefined)) {
    const kalan = [...a.satirlar];
    for (const s of b.satirlar) {
      const i = kalan.findIndex((t) => adSadeles(s.ad) === adSadeles(t.ad) && s.adet === t.adet
        && (s.matrah === undefined || Math.abs(s.matrah - t.haric) <= 1)
        && (s.kdv === undefined || Math.abs(s.kdv - t.kdv) <= 1) && (s.oran === undefined || s.oran === t.kdvOrani));
      if (i < 0) { engeller.push('Belgedeki ürün, adet veya satır vergileri siparişle uyuşmuyor.'); return engeller; }
      kalan.splice(i, 1);
    }
    if (kalan.length) engeller.push('Faturada siparişe ait satırlar eksik.');
  }
  return engeller;
}
const adNormal = (s?: string) => (s ?? '').toLocaleLowerCase('tr').replace(/[^a-z0-9çğıöşü]+/gi, ' ').trim();
const geciciFaturaNoMu = (no?: string) => Boolean(no && /^(TY|HB)-/i.test(no));

/**
 * Belgenin ait olduğu sipariş (STAB-01 §5):
 *  1) ETTN veya resmî GİB fatura numarası daha önce taslakta ya da fatura kaydında tutulmuşsa kesin eşleşir.
 *  2) Belgedeki sipariş numarası (OrderReference ya da notta geçen sipariş/paket no).
 *  3) Sipariş numarası yoksa: henüz kesinleşmiş GİB XML'i olmayan (faturasız ya da TY-/HB- geçici numaralı) siparişler içinde
 *     alıcı VKN/TCKN + kuruşu kuruşuna tutar + tarih aralığı (+ genel TCKN'de alıcı adı ayrımı).
 * Birden fazla aday kalırsa otomatik bağlanmaz; kullanıcı onayına bırakılır.
 */
export function belgeEslestir(b: SatisBelgesi, adaylar: FaturaAdayi[]): { aday?: FaturaAdayi; neden: string } {
  if (b.ettn || (b.no && GIB_BELGE_NO.test(b.no))) {
    const kesin = adaylar.filter((a) =>
      (b.ettn && (a.fatura?.ettn?.toLowerCase() === b.ettn || a.taslak.kayit?.gib?.ettn?.toLowerCase() === b.ettn))
      || (b.no && (a.fatura?.no.toUpperCase() === b.no || a.taslak.kayit?.gib?.belgeNo?.toUpperCase() === b.no)),
    );
    if (kesin.length === 1) return { aday: kesin[0], neden: 'fatura numarası / ETTN' };
    if (kesin.length > 1) return { neden: 'Aynı ETTN veya belge numarası birden fazla siparişte görünüyor; siparişi açıp kontrol edin.' };
  }
  const notlar = b.notlar.join(' ');
  let liste = adaylar.filter((a) => (b.siparisNo && b.siparisNo === a.siparisNo) || notlar.includes(a.siparisNo));
  if (liste.length > 1) {
    const paketli = liste.filter((a) => a.paketNo && notlar.includes(a.paketNo));
    if (paketli.length === 1) liste = paketli;
    else liste = liste.filter((a) => b.toplam !== undefined && Math.abs(a.toplam.genel - b.toplam) <= 1);
  }
  if (liste.length === 1) return { aday: liste[0], neden: 'sipariş numarası' };
  if (liste.length > 1) return { neden: 'Belge birden fazla pakete uyuyor; siparişi açıp o siparişin içinden yükleyin.' };

  let yakin = adaylar.filter((a) =>
    (!a.fatura || (!a.fatura.belge?.imzali && geciciFaturaNoMu(a.fatura.no)))
    && b.toplam !== undefined && Math.abs(a.toplam.genel - b.toplam) <= 1
    && aliciKimligi(a) === (b.aliciKimlik ?? '')
    && b.tarih && b.tarih >= a.tarih.slice(0, 10)
    && Math.abs(Date.parse(b.tarih) - Date.parse(a.tarih)) < 15 * 86_400_000,
  );
  if (yakin.length > 1 && b.aliciAd) {
    const arananAd = adNormal(b.aliciAd);
    if (arananAd) {
      const adIle = yakin.filter((a) => adNormal(a.alici.firma || a.alici.ad) === arananAd);
      if (adIle.length >= 1) yakin = adIle;
    }
  }
  if (yakin.length === 1) return { aday: yakin[0], neden: 'alıcı, tutar ve tarih' };
  return { neden: yakin.length > 1 ? 'Aynı alıcı ve tutarda birden fazla sipariş var; belirsiz eşleşme yapılmadı, siparişi açıp o siparişin içinden yükleyin.' : 'Belgede eşleşen sipariş bulunamadı (sipariş numarası yok, alıcı/tutar uymuyor).' };
}

export const GIB_BELGE_NO = /^[A-Z0-9]{3}20\d{2}\d{9}$/;

/**
 * Yüklenen PDF dosyasını dosya adı veya PDF metin üstverisindeki GİB fatura numarası / ETTN üzerinden
 * kayıtlı (iptal edilmemiş) tekil faturayla eşleştirir. Kesin değilse otomatik bağlamaz.
 */
export function pdfFaturaEslestir(
  dosyaAdi: string,
  pdfVeri: Buffer,
  faturalar: readonly FaturaKaydi[],
  hedef?: { kanal: string; kayit: string },
): { fatura?: FaturaKaydi; neden: string } {
  const gecerli = faturalar.filter((x) => !x.iptal);
  const tarananMetin = `${dosyaAdi}\n${pdfVeri.subarray(0, 65_536).toString('latin1')}`;
  const nolar = new Set([...tarananMetin.matchAll(/\b[A-Z0-9]{3}20\d{2}\d{9}\b/gi)].map((m) => m[0].toUpperCase()));
  const ettnler = new Set([...tarananMetin.matchAll(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi)].map((m) => m[0].toLowerCase()));

  if (nolar.size || ettnler.size) {
    const eslesen = gecerli.filter((f) => nolar.has(f.no.toUpperCase()) || (f.ettn && ettnler.has(f.ettn.toLowerCase())));
    if (eslesen.length === 1) {
      const tek = eslesen[0]!;
      if (hedef && (tek.kanal !== hedef.kanal || tek.kayit !== hedef.kayit)) {
        return { neden: `${dosyaAdi}: PDF ${tek.siparisNo} siparişinin (${tek.no}) faturasına ait; seçili siparişe bağlanmadı.` };
      }
      return { fatura: tek, neden: 'fatura numarası / ETTN' };
    }
    if (eslesen.length > 1) return { neden: `${dosyaAdi}: birden fazla kayıtlı faturayla eşleşti; otomatik bağlanmadı.` };
  }
  if (hedef && !nolar.size && !ettnler.size) {
    const tekHedef = gecerli.filter((f) => f.kanal === hedef.kanal && f.kayit === hedef.kayit);
    if (tekHedef.length === 1) return { fatura: tekHedef[0], neden: 'seçili sipariş' };
  }
  return { neden: `${dosyaAdi}: eşleşen kayıtlı fatura bulunamadı (önce GİB XML belgesini yükleyin ya da dosya adına GIB2026... numarasını verin).` };
}

/** Belge ile taslağın karşılaştırması. engeller boşsa belge bu siparişin kesinleşmiş faturası olarak kaydedilebilir. */
export function belgeDogrula(b: SatisBelgesi, a: FaturaAdayi, o: { saticiVkn?: string; bugun?: string } = {}): { engeller: string[]; bilgiler: string[] } {
  const engeller: string[] = []; const bilgiler: string[] = [];
  const tl = (k: number) => (k / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 }) + ' TL';
  if (!b.imzali) engeller.push('Belgede imza yok: imzalanmamış taslak kesilmiş fatura sayılmaz. Portalda imzaladıktan sonra yeniden indirin.');
  if (!b.no || !GIB_BELGE_NO.test(b.no)) engeller.push(`Belge numarası (${b.no ?? 'yok'}) GİB biçiminde değil.`);
  if (!b.ettn || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(b.ettn)) engeller.push('ETTN okunamadı.');
  if (b.tip && !/^SATIS$/i.test(b.tip)) engeller.push(`Belge türü “${b.tip}”: bu ekran yalnız satış faturası kabul eder.`);
  if (b.profil === 'EARSIVFATURA') bilgiler.push('Belge türü: e-Arşiv fatura.');
  else if (b.profil) bilgiler.push(`Belge türü: e-Fatura (${b.profil}).`);
  const beklenen = aliciKimligi(a);
  // Mesajlar panelde adres çubuğuna (ve sunucu günlüğüne) gidebilir: kimlik numarası yalnız son 4 hanesiyle yazılır
  if ((b.aliciKimlik ?? '') !== beklenen) engeller.push(`Belgedeki alıcı kimliği (${maskele(b.aliciKimlik) ?? 'yok'}) bu siparişin alıcısıyla (${maskele(beklenen)}) aynı değil.`);
  if (b.toplam === undefined || Math.abs(b.toplam - a.toplam.genel) > 1) engeller.push(`Belge toplamı (${b.toplam === undefined ? 'okunamadı' : tl(b.toplam)}) taslak toplamından (${tl(a.toplam.genel)}) farklı.`);
  if (b.kdv === undefined || Math.abs(b.kdv - a.toplam.kdv) > 1) engeller.push(`Belgedeki KDV (${b.kdv === undefined ? 'okunamadı' : tl(b.kdv)}) taslaktaki KDV’den (${tl(a.toplam.kdv)}) farklı.`);
  if (b.matrah !== undefined && b.toplam !== undefined && Math.abs(b.toplam - a.toplam.genel) <= 1 && Math.abs(b.matrah - a.toplam.matrah) > 2) {
    engeller.push(`Belgedeki KDV hariç matrah (${tl(b.matrah)}) taslak matrahından (${tl(a.toplam.matrah)}) farklı.`);
  }
  if (b.kdvOranlari?.length && a.satirlar.length) {
    const beklenenOranlar = new Set(a.satirlar.map((s) => s.kdvOrani));
    const uyumsuz = b.kdvOranlari.filter((oran) => !beklenenOranlar.has(oran));
    if (uyumsuz.length) engeller.push(`Belgedeki satır KDV oranı (%${uyumsuz.join(', %')}) sipariş kalemleriyle uyuşmuyor.`);
  }
  if (b.kalemSayisi && a.satirlar.length && b.kalemSayisi !== a.satirlar.length) {
    bilgiler.push(`Belgede ${b.kalemSayisi} kalem, siparişte ${a.satirlar.length} kalem var.`);
  }
  const bugun = o.bugun ?? new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
  if (!b.tarih) engeller.push('Belge tarihi okunamadı.');
  else if (b.tarih > bugun) engeller.push('Belge tarihi ileri bir tarih.');
  else if (b.tarih < a.tarih.slice(0, 10)) engeller.push('Belge tarihi sipariş tarihinden önce.');
  if (o.saticiVkn) { if (b.saticiVkn !== o.saticiVkn) engeller.push(`Belgedeki satıcı VKN’si (${b.saticiVkn ?? 'yok'}) sizin VKN’nizle aynı değil.`); }
  else bilgiler.push('Satıcı VKN’si Fatura ayarlarında girilmediği için karşılaştırılmadı.');
  if (a.fatura && a.fatura.no.toUpperCase() !== b.no && !/^(TY|HB)-/.test(a.fatura.no)) engeller.push(`Bu siparişte başka numaralı bir fatura (${a.fatura.no}) kayıtlı.`);
  return { engeller, bilgiler };
}
