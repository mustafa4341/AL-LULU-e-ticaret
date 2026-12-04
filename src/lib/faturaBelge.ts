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
import type { FaturaAdayi } from './faturaMerkezi';
import { GENEL_TCKN } from './faturaTaslak';

export type SatisBelgesi = {
  no?: string; ettn?: string; tarih?: string; profil?: string; tip?: string;
  saticiVkn?: string; aliciKimlik?: string; aliciAd?: string;
  siparisNo?: string; notlar: string[];
  matrah?: number; kdv?: number; toplam?: number;
  /**
   * Belgede dolu bir imza alanı (SignatureValue) VAR mı. Bu, elektronik imzanın kriptografik doğrulaması DEĞİLDİR (sertifika zinciri,
   * özet ve XAdES kontrolü yapılmaz); yalnız imzalanmamış portal taslağının "kesilmiş fatura" diye kaydedilmesini engeller.
   */
  imzali: boolean;
};

/* ───── Küçük ZIP okuyucu: GİB portalının "İndir" çıktısı (XML + HTML) için; yalnız depolanmış/deflate kayıtlar ───── */
export function zipCoz(buf: Buffer, enFazla = 20): { ad: string; veri: Buffer }[] {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('ZIP dosyası okunamadı.');
  const adet = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const sonuc: { ad: string; veri: Buffer }[] = [];
  for (let i = 0; i < adet && sonuc.length < enFazla; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('ZIP dizini bozuk.');
    const yontem = buf.readUInt16LE(p + 10);
    const sikisik = buf.readUInt32LE(p + 20);
    const acik = buf.readUInt32LE(p + 24);
    const adUz = buf.readUInt16LE(p + 28), ekUz = buf.readUInt16LE(p + 30), yorumUz = buf.readUInt16LE(p + 32);
    const yerel = buf.readUInt32LE(p + 42);
    const ad = buf.subarray(p + 46, p + 46 + adUz).toString('utf8');
    p += 46 + adUz + ekUz + yorumUz;
    if (acik > 5 * 1024 * 1024) continue; // aşırı büyük kayıt (sıkıştırma bombası) atlanır
    const veriBas = yerel + 30 + buf.readUInt16LE(yerel + 26) + buf.readUInt16LE(yerel + 28);
    const ham = buf.subarray(veriBas, veriBas + sikisik);
    if (yontem === 0) sonuc.push({ ad, veri: Buffer.from(ham) });
    else if (yontem === 8) sonuc.push({ ad, veri: inflateRawSync(ham, { maxOutputLength: 5 * 1024 * 1024 }) });
  }
  return sonuc;
}

/** Yüklenen dosyadan XML metinleri: .xml doğrudan, .zip içindeki .xml'ler */
export function belgeXmlleri(ad: string, veri: Buffer): string[] {
  const zipMi = veri.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  if (zipMi) return zipCoz(veri).filter((x) => /\.xml$/i.test(x.ad)).map((x) => x.veri.toString('utf8'));
  const metin = veri.toString('utf8').replace(/^﻿/, '');
  if (!/^\s*</.test(metin)) throw new Error(`${ad}: XML ya da ZIP değil. GİB portalından “İndir” ile aldığınız dosyayı yükleyin (PDF’i ayrıca ekleyebilirsiniz).`);
  return [metin];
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
  const satirsiz = blokSil(govde, 'InvoiceLine');
  const tarih = metin(ilk(govde, 'IssueDate'));
  return {
    no: metin(ilk(govde, 'ID'))?.toUpperCase().slice(0, 40), ettn: metin(ilk(govde, 'UUID'))?.toLowerCase().slice(0, 40),
    tarih: tarih && /^\d{4}-\d{2}-\d{2}$/.test(tarih) ? tarih : undefined,
    profil: metin(ilk(govde, 'ProfileID')), tip: metin(ilk(govde, 'InvoiceTypeCode')),
    saticiVkn: kimlik(satici), aliciKimlik: kimlik(alici), aliciAd: aliciAd?.slice(0, 200),
    siparisNo: metin(ilk(ilk(govde, 'OrderReference'), 'ID')),
    notlar: tumu(satirsiz, 'Note').map((x) => metin(x) ?? '').filter(Boolean).slice(0, 20),
    matrah: kurus(ilk(toplamlar, 'TaxExclusiveAmount')),
    kdv: kurus(ilk(ilk(satirsiz, 'TaxTotal'), 'TaxAmount')),
    toplam: kurus(ilk(toplamlar, 'PayableAmount')) ?? kurus(ilk(toplamlar, 'TaxInclusiveAmount')),
    imzali,
  };
}

/** Kimlik numarasını son 4 hane dışında gizler (11111111111 genel numara olduğu için açık kalır) */
export const maskele = (k?: string) => (!k || k === GENEL_TCKN || k.length <= 4 ? k : '•'.repeat(k.length - 4) + k.slice(-4));
const aliciKimligi = (a: FaturaAdayi) => (a.alici.tip === 'kurumsal' ? (a.alici.vergiNo ?? '') : (a.alici.tckn || GENEL_TCKN));

/**
 * Belgenin ait olduğu sipariş: önce belgedeki sipariş numarası (OrderReference ya da notta geçen sipariş/paket no), yoksa
 * alıcı kimliği + tutar + tarih yakınlığıyla. Birden fazla aday kalırsa eşleşme yapılmaz (yanlış siparişe yazılmaz).
 */
export function belgeEslestir(b: SatisBelgesi, adaylar: FaturaAdayi[]): { aday?: FaturaAdayi; neden: string } {
  const notlar = b.notlar.join(' ');
  let liste = adaylar.filter((a) => (b.siparisNo && b.siparisNo === a.siparisNo) || notlar.includes(a.siparisNo));
  if (liste.length > 1) {
    const paketli = liste.filter((a) => a.paketNo && notlar.includes(a.paketNo));
    if (paketli.length === 1) liste = paketli;
    else liste = liste.filter((a) => b.toplam !== undefined && Math.abs(a.toplam.genel - b.toplam) <= 1);
  }
  if (liste.length === 1) return { aday: liste[0], neden: 'sipariş numarası' };
  if (liste.length > 1) return { neden: 'Belge birden fazla pakete uyuyor; siparişi açıp o siparişin içinden yükleyin.' };
  const yakin = adaylar.filter((a) => !a.fatura && b.toplam !== undefined && Math.abs(a.toplam.genel - b.toplam) <= 1
    && aliciKimligi(a) === (b.aliciKimlik ?? '') && b.tarih && Math.abs(Date.parse(b.tarih) - Date.parse(a.tarih)) < 15 * 86_400_000);
  if (yakin.length === 1) return { aday: yakin[0], neden: 'alıcı, tutar ve tarih' };
  return { neden: yakin.length > 1 ? 'Aynı alıcı ve tutarda birden fazla sipariş var; siparişi açıp o siparişin içinden yükleyin.' : 'Belgede eşleşen sipariş bulunamadı (sipariş numarası yok, alıcı/tutar uymuyor).' };
}

export const GIB_BELGE_NO = /^[A-Z0-9]{3}20\d{2}\d{9}$/;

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
  const bugun = o.bugun ?? new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
  if (!b.tarih) engeller.push('Belge tarihi okunamadı.');
  else if (b.tarih > bugun) engeller.push('Belge tarihi ileri bir tarih.');
  else if (b.tarih < a.tarih.slice(0, 10)) engeller.push('Belge tarihi sipariş tarihinden önce.');
  if (o.saticiVkn) { if (b.saticiVkn !== o.saticiVkn) engeller.push(`Belgedeki satıcı VKN’si (${b.saticiVkn ?? 'yok'}) sizin VKN’nizle aynı değil.`); }
  else bilgiler.push('Satıcı VKN’si Fatura ayarlarında girilmediği için karşılaştırılmadı.');
  if (a.fatura && a.fatura.no.toUpperCase() !== b.no && !/^(TY|HB)-/.test(a.fatura.no)) engeller.push(`Bu siparişte başka numaralı bir fatura (${a.fatura.no}) kayıtlı.`);
  return { engeller, bilgiler };
}
