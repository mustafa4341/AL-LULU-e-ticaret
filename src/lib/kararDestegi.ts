/**
 * Fiyat karar desteği (OPT-04 / P1-3, 07.12.2026). Ortak fiyat motorunun üstünde, yalnız HESAPLAR ve ÖNERİR:
 * hiçbir fiyat, komisyon ya da kargo firması kendiliğinden değişmez; öneri yalnız ekrandaki kutuyu doldurur.
 *
 *  - Üç kanalda tahmini birim kâr ve son 90 günün gerçekleşen ortalaması (satış defterinden, satış anındaki maliyetle)
 *  - Zararsız alt sınır, hedef TL kâr ve hedef % marj fiyatı
 *  - Komisyon değişikliğinin etkisi, kanalın anlaşmalı kargo firmalarıyla karşılaştırma (yalnız o kanalın tarifesindeki firmalar)
 *  - İade riski düzeltmeli beklenen kâr (az veride uyarı; ürün verisi azsa kanal ortalaması, o da azsa tahmin yok)
 *  - Fiyat değişikliğinde aynı toplam kâr için gereken adet çarpanı (satış tahmini DEĞİL, yalnız aritmetik eşitlik)
 */
import { kargoFirmaAdi, KARGO_FIRMALARI, marjFiyati, satisHesabi, zararsizFiyat, hedefFiyat, type GirdiTabani } from './hepsiburadaTarife';
import { kargoTahmini, tyFirmaAdi } from './kargoTarife';
import { TY_BAREM_BANTLARI, TY_BAREM_DESI_SINIRI, TY_KARGO_TABLOSU } from './trendyolKargoTablosu';
import { kanalGirdisi } from './kampanya';
import type { FiyatBaglami, FiyatKanali } from './fiyatMotoru';
import type { DefterSatiri } from './satisDefteri';
import type { Urun } from './sema';

/** İade oranı / gerçekleşen kâr için en az satış adedi: altında "veri az" */
export const EN_AZ_SATIS = 10;

/** Kanalın girdisi, oran bilinmiyorsa undefined */
function tamGirdi(b: FiyatBaglami, u: Urun, kanal: FiyatKanali, oranBp?: number): (GirdiTabani & { oranBp: number }) | undefined {
  const { girdi } = kanalGirdisi(u, kanal, b.finans, b.ayar, b.firmalar, b.webKargo);
  const oran = oranBp ?? girdi.oranBp;
  return oran === undefined ? undefined : { ...girdi, oranBp: oran };
}

/** Aynı girdiyi başka bir kargo firmasıyla (o kanalın tarifesinden; TY baremi dahil) */
function firmaIle(g: GirdiTabani & { oranBp: number }, kanal: FiyatKanali, firma: string): GirdiTabani & { oranBp: number } {
  const desi = g.desi;
  if (kanal === 'trendyol') {
    return {
      ...g, kargoFirmasi: firma,
      kargoNet: kargoTahmini({ kanal: 'trendyol', firma, desi }).net,
      kargoFn: (fiyat: number) => kargoTahmini({ kanal: 'trendyol', firma, desi, tutar: fiyat }).net,
      ...(desi <= TY_BAREM_DESI_SINIRI ? { kirilmalar: TY_BAREM_BANTLARI.flatMap((x) => [x.alt, x.ust]) } : { kirilmalar: [] }),
    };
  }
  const { kargoFn: _f, ...geri } = g;
  return { ...geri, kargoFirmasi: firma, kargoNet: kargoTahmini({ kanal: kanal === 'web' ? 'web' : 'hepsiburada', firma, desi }).net };
}

export type KargoSecenegi = { firma: string; ad: string; kargoNet?: number; netKar?: number; fark?: number; basaBas?: number; mevcut: boolean };
/**
 * Kanalın anlaşmalı firmalarıyla karşılaştırma (yalnız o kanalın resmî/kayıtlı tarifesindeki firmalar). Web'de kargo anlaşması
 * olmadığından karşılaştırma yapılmaz (boş liste). Firma değişikliği satıcı panelinden yapılır; bu yalnız etkiyi gösterir.
 */
export function kargoKarsilastirmasi(b: FiyatBaglami, u: Urun, kanal: FiyatKanali, fiyatKurus: number): KargoSecenegi[] {
  if (kanal === 'web') return [];
  const g = tamGirdi(b, u, kanal);
  if (!g || g.maliyet === undefined) return [];
  const mevcut = satisHesabi({ ...g, fiyat: fiyatKurus }).netKar;
  const firmalar = kanal === 'trendyol' ? TY_KARGO_TABLOSU.map((t) => t.kod) : KARGO_FIRMALARI.map((k) => k.kod);
  return firmalar.map((firma) => {
    const fg = firmaIle(g, kanal, firma);
    const h = satisHesabi({ ...fg, fiyat: fiyatKurus });
    const kargoNet = fg.kargoFn?.(fiyatKurus) ?? fg.kargoNet;
    return {
      firma, ad: kanal === 'trendyol' ? tyFirmaAdi(firma) : kargoFirmaAdi(firma), kargoNet, netKar: h.netKar,
      fark: h.netKar !== undefined && mevcut !== undefined ? h.netKar - mevcut : undefined,
      basaBas: zararsizFiyat(fg).guvenliAlt, mevcut: firma === g.kargoFirmasi,
    };
  }).filter((x) => x.kargoNet !== undefined).sort((a, b) => (b.netKar ?? -Infinity) - (a.netKar ?? -Infinity));
}

export type KomisyonEtkisi = { oranBp: number; degisimBp: number; netKar?: number; fark?: number; basaBas?: number };
/** Komisyon oranı ±puan değişirse birim kâr ve zararsız alt sınır (kampanya/özel komisyon pazarlığında) */
export function komisyonEtkisi(b: FiyatBaglami, u: Urun, kanal: FiyatKanali, fiyatKurus: number, degisimler = [-300, -100, 100, 300]): KomisyonEtkisi[] {
  if (kanal === 'web') return [];
  const g = tamGirdi(b, u, kanal);
  if (!g) return [];
  const mevcut = satisHesabi({ ...g, fiyat: fiyatKurus }).netKar;
  return degisimler.map((d) => {
    const oranBp = Math.max(0, g.oranBp + d);
    const h = satisHesabi({ ...g, oranBp, fiyat: fiyatKurus });
    return { oranBp, degisimBp: d, netKar: h.netKar, fark: h.netKar !== undefined && mevcut !== undefined ? h.netKar - mevcut : undefined, basaBas: zararsizFiyat({ ...g, oranBp }).guvenliAlt };
  });
}

/** Hedef net kâr (TL, kuruş) ya da hedef marj için güvenli fiyat (kuruş) */
export function hedefFiyatlari(b: FiyatBaglami, u: Urun, kanal: FiyatKanali, hedef: { tlKurus?: number; marj?: number }): { tl?: number; marj?: number; basaBas?: number } {
  const g = tamGirdi(b, u, kanal);
  if (!g) return {};
  return {
    ...(hedef.tlKurus !== undefined ? { tl: hedefFiyat(g, hedef.tlKurus) } : {}),
    ...(hedef.marj !== undefined ? { marj: marjFiyati(g, hedef.marj) } : {}),
    basaBas: zararsizFiyat(g).guvenliAlt,
  };
}

/**
 * Fiyat değişince AYNI TOPLAM KÂR için gereken adet çarpanı = eski birim kâr / yeni birim kâr. Satış tahmini değildir.
 * Yeni birim kâr ≤ 0 ise çarpan yoktur: adet artsa da toplam kâr artmaz (zarar büyür).
 */
export function gerekliAdetCarpani(eskiBirimKar: number, yeniBirimKar: number): { carpan?: number; zarar: boolean } {
  if (yeniBirimKar <= 0) return { zarar: true };
  if (eskiBirimKar <= 0) return { carpan: 0, zarar: false };
  return { carpan: Math.round((eskiBirimKar / yeniBirimKar) * 100) / 100, zarar: false };
}

export type GerceklesenKar = { kanal: FiyatKanali; adet: number; ortalama?: number; kesinAdet: number; yeterli: boolean };
/** Son `gun` günde gerçekleşen birim net kâr ortalaması (satış satırları; iadeler ayrı ölçülür). Az satışta "yeterli değil". */
export function gerceklesenKar(defter: DefterSatiri[], urunId: string, kanal: FiyatKanali, bugun: string, gun = 90): GerceklesenKar {
  const bas = new Date(Date.parse(bugun + 'T12:00:00+03:00') - gun * 86_400_000).toISOString().slice(0, 10);
  const satir = defter.filter((r) => r.tur === 'satis' && r.urunId === urunId && r.kanal === kanal && r.gun >= bas && r.gun <= bugun && r.netKar !== undefined && r.adet > 0);
  const adet = satir.reduce((t, r) => t + r.adet, 0);
  const toplam = satir.reduce((t, r) => t + r.netKar!, 0);
  return { kanal, adet, ...(adet ? { ortalama: Math.round(toplam / adet) } : {}), kesinAdet: satir.filter((r) => r.durum === 'kesin').reduce((t, r) => t + r.adet, 0), yeterli: adet >= EN_AZ_SATIS };
}

export type IadeRiski = { oran?: number; satis: number; iade: number; ortalamaKayip?: number; kaynak: 'urun' | 'kanal' | 'yok'; uyari?: string };
/**
 * İade oranı (iade edilen adet / satılan adet, son `gun` gün) ve iade başına ortalama kayıp (dönüş kargosu, geri alınmayan kesinti,
 * hasar: iade-kaybi satırları). Ürünün satışı < 10 ise kanalın genel oranı; o da < 10 ise tahmin yapılmaz.
 */
export function iadeRiski(defter: DefterSatiri[], urunId: string, kanal: FiyatKanali, bugun: string, gun = 180): IadeRiski {
  const bas = new Date(Date.parse(bugun + 'T12:00:00+03:00') - gun * 86_400_000).toISOString().slice(0, 10);
  const donem = defter.filter((r) => r.kanal === kanal && r.gun >= bas && r.gun <= bugun);
  const olc = (l: DefterSatiri[]) => {
    const satis = l.filter((r) => r.tur === 'satis').reduce((t, r) => t + r.adet, 0);
    const iade = -l.filter((r) => r.tur === 'iade').reduce((t, r) => t + r.adet, 0);
    const kayiplar = l.filter((r) => r.tur === 'iade-kaybi' && r.netKar !== undefined);
    const siparisBasi = new Map<string, number>();
    for (const r of kayiplar) siparisBasi.set(r.siparisNo, (siparisBasi.get(r.siparisNo) ?? 0) - r.netKar!);
    const kayipToplam = [...siparisBasi.values()].reduce((t, x) => t + x, 0);
    return { satis, iade: Math.max(0, iade), ortalamaKayip: siparisBasi.size ? Math.round(kayipToplam / siparisBasi.size) : undefined };
  };
  const urun = olc(donem.filter((r) => r.urunId === urunId));
  if (urun.satis >= EN_AZ_SATIS) return { oran: urun.iade / urun.satis, ...urun, kaynak: 'urun' };
  const kanalOlc = olc(donem);
  if (kanalOlc.satis >= EN_AZ_SATIS) {
    return { oran: kanalOlc.iade / kanalOlc.satis, satis: urun.satis, iade: urun.iade, ortalamaKayip: kanalOlc.ortalamaKayip, kaynak: 'kanal',
      uyari: `Bu üründe son ${gun} günde ${urun.satis} satış var (en az ${EN_AZ_SATIS} gerekir); kanalın genel iade oranı kullanıldı.` };
  }
  return { satis: urun.satis, iade: urun.iade, kaynak: 'yok', uyari: `Yeterli satış verisi yok (son ${gun} günde kanalda ${kanalOlc.satis} satış); iade riski tahmin edilmedi.` };
}

/**
 * İade riski düzeltmeli beklenen birim kâr = (1 − r)·K − r·Z. Z (iade başına kayıp) bilinmiyorsa satıcının ödediği gidiş + dönüş
 * kargosu (2 × kargo, KDV hariç) varsayılır ve bu açıkça yazılır.
 */
export function beklenenKar(birimKar: number, risk: IadeRiski, varsayilanKayip?: number): { deger?: number; kayip?: number; kayipVarsayim: boolean } {
  if (risk.oran === undefined) return { kayipVarsayim: false };
  const kayip = risk.ortalamaKayip ?? varsayilanKayip;
  if (kayip === undefined) return { kayipVarsayim: false };
  return { deger: Math.round((1 - risk.oran) * birimKar - risk.oran * kayip), kayip, kayipVarsayim: risk.ortalamaKayip === undefined };
}
