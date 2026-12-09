import type { Kampanya } from './finans';
import { satisHesabi, type HesapGirdisi } from './hepsiburadaTarife';

type Indirim = Pick<Kampanya, 'indirimTur' | 'deger' | 'enCok' | 'altLimit'>;
/** Kalan fiyat üzerinden indirim tutarı (kuruş) */
export function indirimTutari(k: Indirim, fiyat: number): number {
  if (k.altLimit !== undefined && fiyat < k.altLimit) return 0;
  const ham = k.indirimTur === 'yuzde' ? Math.round((fiyat * k.deger) / 10_000)
    : k.indirimTur === 'tutar' ? k.deger
      : k.indirimTur === 'fiyat' ? fiyat - k.deger : 0;
  return Math.max(0, Math.min(fiyat, k.enCok === undefined ? ham : Math.min(ham, k.enCok)));
}

export type KampanyaSonucu = {
  uygulanan: { ad: string; tur: Kampanya['tur']; indirim: number; satici: number; platform: number }[];
  /** Müşterinin ödeyeceği */
  musteri: number;
  /** Satıcının gelir tabanı (platform payı düşülmez) */
  saticiGeliri: number;
  saticiIndirimi: number;
  platformIndirimi: number;
  /** Uygulanan komisyon oranı (baz puan) ve özel oran mı */
  oranBp?: number;
  ozelOran: boolean;
  /** Komisyon (KDV dahil) ÷ satıcı geliri */
  efektifBp?: number;
  netKar?: number;
  marj?: number;
  hesabaYatan?: number;
  hesap?: ReturnType<typeof satisHesabi>;
};

/** Kampanya sonrası tek ürün hesabı. `girdi.oranBp` ürünün normal komisyonudur; oran bilinmiyorsa kâr hesaplanmaz. */
export function kampanyaHesabi(
  fiyat: number,
  kampanyalar: Pick<Kampanya, 'ad' | 'tur' | 'indirimTur' | 'deger' | 'enCok' | 'altLimit' | 'saticiPayiBp' | 'komisyonBp' | 'fiyatUst'>[],
  girdi: Omit<HesapGirdisi, 'fiyat' | 'oranBp'> & { oranBp?: number },
): KampanyaSonucu {
  let kalan = fiyat;
  let saticiIndirimi = 0;
  const uygulanan: KampanyaSonucu['uygulanan'] = [];
  for (const tur of ['kampanya', 'sepet', 'kupon'] as const) {
    const aday = kampanyalar.filter((k) => k.tur === tur).map((k) => ({ k, indirim: indirimTutari(k, kalan) }))
      .sort((a, b) => b.indirim - a.indirim)[0];
    if (!aday || aday.indirim <= 0) continue;
    const satici = Math.round((aday.indirim * aday.k.saticiPayiBp) / 10_000);
    uygulanan.push({ ad: aday.k.ad, tur, indirim: aday.indirim, satici, platform: aday.indirim - satici });
    kalan -= aday.indirim;
    saticiIndirimi += satici;
  }
  const saticiGeliri = fiyat - saticiIndirimi;
  // Özel oran: katılınan kampanyanın oranı. Fiyat üst sınırı varsa satıcı geliri sınırı aşmamalı (Trendyol komisyon tarifesi mantığı)
  const oranlar = kampanyalar
    .filter((k) => k.komisyonBp !== undefined && (k.fiyatUst === undefined || saticiGeliri <= k.fiyatUst))
    .filter((k) => k.tur === 'komisyon' || uygulanan.some((u) => u.tur === k.tur && u.ad === k.ad))
    .map((k) => k.komisyonBp!);
  const ozelOran = oranlar.length > 0;
  const oranBp = ozelOran ? Math.min(...oranlar) : girdi.oranBp;
  const sonuc: KampanyaSonucu = {
    uygulanan, musteri: kalan, saticiGeliri, saticiIndirimi, platformIndirimi: fiyat - kalan - saticiIndirimi, oranBp, ozelOran,
  };
  if (oranBp === undefined || saticiGeliri <= 0) return sonuc;
  const h = satisHesabi({ ...girdi, oranBp, fiyat: saticiGeliri });
  const komisyon = h.kalemler[0]!.net + h.kalemler[0]!.kdv;
  return { ...sonuc, efektifBp: Math.round((komisyon * 10_000) / saticiGeliri), netKar: h.netKar, marj: h.marj, hesabaYatan: h.hesabaYatan, hesap: h };
}
