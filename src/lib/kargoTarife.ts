/**
 * Merkezi kargo tarifesi (03.12.2026, maliyet ve kârlılık denetimi).
 *
 * Kargo ücreti; kanal + kargo firması + satış günü + desi (+ Trendyol'da sipariş tutarı/barem) ile bulunur. Ürünün üzerine
 * sabit tutar yazılmaz. Her dönem başlangıç tarihiyle saklanır; yeni tarife gelince yeni dönem eklenir, eskisi silinmez
 * (geçmiş satışlar kendi günündeki tarifeyle kalır).
 *
 *  - Trendyol: Trendyol anlaşmalı kargo tarifesi (trendyolKargoTablosu.ts). DHL eCommerce sütunu 06.12.2026'da resmî Trendyol
 *    tablosuyla (13.07.2026 itibarıyla geçerli) birebir doğrulandı → `dogrulandi: true`; diğer firmalar üçüncü taraf kaynağı,
 *    `dogrulandi: false`. Gerçek tutar kargo faturası detayından (cargo-invoice items) gelince o kullanılır.
 *  - Hepsiburada: kullanıcının HB'den indirdiği desi/fiyat belgesi (hepsiburadaKargoTablosu.ts), siparişe atanan firma.
 *  - Web: kendi kargo anlaşmamız yok. Tahmin HB belgesindeki seçili firma tarifesiyle yapılır ama her zaman
 *    "doğrulanmadı" işaretlenir; sıfır kargo varsayılmaz.
 */
import type { Finans } from './finans';
import { KARGO_TABLO_TARIHI, desiYuvarla, kargoKodu, kargoUcreti } from './hepsiburadaTarife';
import {
  TY_BAREM, TY_BAREM_BANTLARI, TY_BAREM_DESI_SINIRI, TY_BAREM_TARIHI, TY_DOGRULANAN, TY_HIZMET_BEDELI, TY_KARGO_TABLOSU, TY_SON_DESI, TY_TABLO_TARIHI,
} from './trendyolKargoTablosu';

export type KargoKanali = 'trendyol' | 'hepsiburada' | 'web';

export type KargoTahmini = {
  /** KDV hariç kuruş; tarifede yoksa undefined (sahte 0 TL kargo üretilmez) */
  net?: number;
  firma: string;
  firmaAdi: string;
  /** Kullanılan tarife dönemi, ör. "Trendyol 05.10.2026" */
  tarife?: string;
  /** Tarifenin kaynağı resmî belge/panel mi (true), üçüncü taraf/varsayım mı (false) */
  dogrulandi: boolean;
  barem?: boolean;
  uyari?: string;
};

const TR_TARIH = (gun: string) => gun.split('-').reverse().join('.');

/** Trendyol tarifesindeki firma kodu ("DHL eCommerce Marketplace" → dhl, "Trendyol Express" → tex) */
export function tyFirmaKodu(ad?: string): string | undefined {
  const temiz = (ad ?? '').toLocaleLowerCase('tr').replace(/[^a-z]/g, '');
  if (!temiz) return undefined;
  if (temiz === 'tex' || temiz.startsWith('trendyolexpress')) return 'tex';
  const kod = kargoKodu(ad);
  return kod && TY_KARGO_TABLOSU.some((t) => t.kod === kod) ? kod : undefined;
}

export const tyFirmaAdi = (kod: string) => TY_KARGO_TABLOSU.find((t) => t.kod === kod)?.ad ?? kod;

/** Trendyol tarifesinden desi ücreti (KDV hariç kuruş) */
export function tyDesiUcreti(firma: string, desi: number): number | undefined {
  const t = TY_KARGO_TABLOSU.find((x) => x.kod === firma);
  if (!t || !Number.isFinite(desi) || desi < 0) return undefined;
  const d = desiYuvarla(desi);
  return d <= TY_SON_DESI ? t.acik[d] : undefined;
}

/** Trendyol barem ücreti: 10 desiye kadar ve sipariş tutarı (KDV dahil kuruş) 350 TL altındaysa */
export function tyBaremUcreti(firma: string, desi: number, siparisTutari: number, hizli = false): number | undefined {
  const satir = TY_BAREM[firma];
  if (!satir || !(desi <= TY_BAREM_DESI_SINIRI) || !Number.isFinite(siparisTutari)) return undefined;
  const bant = TY_BAREM_BANTLARI.findIndex((b) => siparisTutari >= b.alt && siparisTutari < b.ust);
  if (bant < 0) return undefined;
  return satir[bant * 2 + (hizli ? 0 : 1)];
}

/**
 * Bir gönderinin kargo maliyeti tahmini (KDV hariç). `tutar`: KDV dahil sipariş tutarı (kuruş) — Trendyol baremi için.
 * Tarife dönemi satış gününden sonra başlıyorsa tutar verilmez (eski dönemin tablosu sistemde yok).
 */
export function kargoTahmini(g: { kanal: KargoKanali; firma?: string; desi?: number; gun?: string; tutar?: number; hizli?: boolean }): KargoTahmini {
  if (g.kanal === 'trendyol') {
    const firma = tyFirmaKodu(g.firma) ?? g.firma ?? 'dhl';
    // Resmî belgeyle doğrulanan firma (DHL): o belgenin geçerlilik gününden beri; diğerleri üçüncü taraf tablosunun gününden
    const resmi = TY_DOGRULANAN[firma];
    const baslangic = resmi?.baslangic ?? TY_TABLO_TARIHI;
    const sonuc: KargoTahmini = { firma, firmaAdi: tyFirmaAdi(firma), tarife: `Trendyol ${TR_TARIH(baslangic)}${resmi ? ' (resmî tablo)' : ''}`, dogrulandi: !!resmi };
    if (g.desi === undefined) return { ...sonuc, uyari: 'Ürün desisi girilmemiş' };
    if (g.gun && g.gun < baslangic) return { ...sonuc, uyari: `Satış gününde (${TR_TARIH(baslangic)} öncesi) geçerli Trendyol tarifesi sistemde yok` };
    const barem = g.tutar !== undefined && (!g.gun || g.gun >= TY_BAREM_TARIHI) ? tyBaremUcreti(firma, g.desi, g.tutar, g.hizli) : undefined;
    if (barem !== undefined) return { ...sonuc, net: barem, barem: true };
    const net = tyDesiUcreti(firma, g.desi);
    return net === undefined ? { ...sonuc, uyari: `${tyFirmaAdi(firma)} için ${g.desi} desi Trendyol tarifesinde yok` } : { ...sonuc, net };
  }
  const firma = (g.kanal === 'hepsiburada' ? kargoKodu(g.firma) : kargoKodu(g.firma)) ?? g.firma ?? 'aras';
  const firmaAdi = KARGO_ADLARI[firma] ?? firma;
  const sonuc: KargoTahmini = {
    firma, firmaAdi, tarife: `Hepsiburada belgesi ${TR_TARIH(KARGO_TABLO_TARIHI)}`,
    dogrulandi: g.kanal === 'hepsiburada',
    ...(g.kanal === 'web' ? { uyari: 'Web için kargo anlaşması tanımlı değil; tutar Hepsiburada tarifesiyle tahmin, doğrulanmadı' } : {}),
  };
  if (g.desi === undefined) return { ...sonuc, uyari: 'Ürün desisi girilmemiş' };
  if (g.gun && g.gun < KARGO_TABLO_TARIHI) return { ...sonuc, uyari: `Satış gününde (${TR_TARIH(KARGO_TABLO_TARIHI)} öncesi) geçerli kargo tarifesi kayıtlı değil` };
  const net = kargoUcreti(firma, g.desi);
  return net === undefined ? { ...sonuc, uyari: `${firmaAdi} için ${g.desi} desi tarifede yok` } : { ...sonuc, net };
}

const KARGO_ADLARI: Record<string, string> = {
  aras: 'Aras Kargo', dhl: 'DHL', hepsijet: 'hepsiJET', kolaygelsin: 'Kolay Gelsin', ptt: 'PTT Kargo', surat: 'Sürat Kargo',
  yurtici: 'Yurtiçi Kargo', cevatedarik: 'Ceva Tedarik', cevalojistik: 'Ceva Lojistik', hepsijetxl: 'hepsiJET XL', horoz: 'Horoz Lojistik',
};

/**
 * Trendyol platform hizmet bedeli (sipariş başına, KDV hariç kuruş). 15.06.2026 öncesi satışlarda 0.
 * Faturası ekstreye sipariş bazında gelirse ekstre tutarı kullanılır; bu yalnız tahmindir.
 */
export function tyHizmetBedeli(gun?: string, ayniGun = false): number {
  if (gun && gun < TY_HIZMET_BEDELI.baslangic) return 0;
  return ayniGun ? TY_HIZMET_BEDELI.ayniGun : TY_HIZMET_BEDELI.standart;
}

/**
 * Trendyol kargo faturası detayındaki bu siparişin gönderi ya da iade (dönüş) kargo bedeli. Yoksa undefined.
 * Kalem tutarının KDV durumu faturada belirlenir (kdvDahil); belirlenemediyse KDV dahil kabul edilir (hakedişten düşen tutar).
 */
export function tyKargoKalemi(f: Pick<Finans, 'tyKargoFaturalari'>, siparisNo: string, tur: 'gonderi' | 'iade'): { net: number; dahil: number; desi?: number } | undefined {
  let net = 0, dahil = 0, desi: number | undefined, bulundu = false;
  for (const fatura of Object.values(f.tyKargoFaturalari ?? {})) {
    for (const k of fatura.kalemler) {
      if (k.siparisNo !== siparisNo || k.tur !== tur) continue;
      bulundu = true;
      if (fatura.kdvDahil === false) { net += k.tutar; dahil += k.tutar + Math.round(k.tutar / 5); }
      else { dahil += k.tutar; net += Math.round((k.tutar * 100) / 120); }
      if (k.desi !== undefined) desi = (desi ?? 0) + k.desi;
    }
  }
  return bulundu ? { net, dahil, ...(desi !== undefined ? { desi } : {}) } : undefined;
}

/**
 * Hacimsel desi: en × boy × yükseklik (cm) / 3000; brüt ağırlık (kg) bundan büyükse ağırlık esas alınır.
 * Kargo firmaları küsuratı bir üst desiye yuvarlar. Ölçü eksikse undefined.
 */
export function hacimselDesi(o?: { en?: number; boy?: number; yukseklik?: number; kg?: number }): number | undefined {
  if (!o || !(o.en! > 0 && o.boy! > 0 && o.yukseklik! > 0)) return undefined;
  const hacim = (o.en! * o.boy! * o.yukseklik!) / 3000;
  return Math.max(0, Math.ceil(Math.max(hacim, o.kg ?? 0) - 1e-9));
}
