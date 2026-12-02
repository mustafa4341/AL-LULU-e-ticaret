/**
 * Kampanya, kupon, sepette indirim ve özel komisyon — satıştan ÖNCEKİ tahmin (gerçekleşen satışın kârı her zaman siparişten/ekstreden).
 *
 * Nereden gelir:
 *  • Otomatik: Trendyol onaylı ilan servisi (müşterinin gördüğü fiyat + ilanın güncel komisyonu) ve siparişlerdeki indirim ayrımı
 *    (Trendyol lineSellerDiscount/lineTyDiscount, Hepsiburada merchantDiscount/hbDiscount).
 *  • Elle: Trendyol'un kampanya/kupon listesi veren bir satıcı servisi yok (developers.trendyol.com, 12.2026); panelde katılınan
 *    kampanya burada tanımlanır.
 * Hesap kuralı: müşteri = fiyat − bütün indirim; satıcı geliri = fiyat − yalnız satıcının payı; komisyon satıcı geliri üzerinden.
 * Aynı türden en yüksek tek indirim uygulanır; sıra kampanya → sepette → kupon (her biri kalan fiyat üzerinden).
 */
import { finansGunu, type Finans, type Kampanya } from './finans';
import { hbKategori, kategoriOnerisi, satisHesabi, type HesapGirdisi } from './hepsiburadaTarife';
import { SATIS_DURUMLARI, kanalHedefFiyati, testKaydiMi, type EnvanterAyarlari, type Kanal, type PazaryeriSiparisi } from './pazaryeri';
import type { Urun } from './sema';

export const KAMPANYA_TURLERI = { kampanya: 'Kampanya / flaş fiyat', sepet: 'Sepette indirim', kupon: 'Kupon', komisyon: 'Yalnız özel komisyon' } as const;
export const INDIRIM_TURLERI = { yuzde: 'Yüzde (%)', tutar: 'Tutar (TL)', fiyat: 'Kampanyalı fiyat (TL)', yok: 'İndirim yok' } as const;

export type KampanyaDurumu = 'aktif' | 'planli' | 'bitti' | 'kapali';
export const kampanyaDurumu = (k: Pick<Kampanya, 'bas' | 'son' | 'kapali'>, gun = finansGunu()): KampanyaDurumu =>
  k.kapali ? 'kapali' : k.bas > gun ? 'planli' : k.son && k.son < gun ? 'bitti' : 'aktif';

export const kampanyaKapsar = (k: Pick<Kampanya, 'kanal' | 'urunler'>, kanal: Kampanya['kanal'], urunId: string) =>
  k.kanal === kanal && (!k.urunler.length || k.urunler.includes(urunId));

/** Ürünün bu kanalda bugün geçerli kampanyaları */
export const urunKampanyalari = (f: Pick<Finans, 'kampanyalar'>, kanal: Kampanya['kanal'], urunId: string, gun = finansGunu()) =>
  f.kampanyalar.filter((k) => kampanyaKapsar(k, kanal, urunId) && kampanyaDurumu(k, gun) === 'aktif');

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
  return { ...sonuc, efektifBp: Math.round((komisyon * 10_000) / saticiGeliri), netKar: h.netKar, marj: h.marj, hesabaYatan: h.hesabaYatan };
}

export type GerceklesenIndirim = {
  kanal: Kanal; urunId: string; adet: number; indirimliAdet: number; saticiIndirimi: number; kanalIndirimi: number;
  /** İndirimsiz brüt (müşteri ödemesi + iki indirim) */
  brut: number; sonGun: string; sonKomisyonBp?: number;
};
/** Son `gun` gündeki siparişlerde ürün başına gerçekleşen indirim: kim karşıladı (kanal servisinden, elle girilmez). */
export function gerceklesenIndirimler(siparisler: PazaryeriSiparisi[], gun = 30, simdi = Date.now()): GerceklesenIndirim[] {
  const sinir = simdi - gun * 86_400_000;
  const m = new Map<string, GerceklesenIndirim & { sonAn: number }>();
  for (const s of siparisler) {
    const an = Date.parse(s.tarih);
    if (testKaydiMi(s) || !Number.isFinite(an) || an < sinir) continue;
    for (const k of s.kalemler) {
      if (!k.urunId || !SATIS_DURUMLARI.has(k.durum)) continue;
      const anahtar = s.kanal + '|' + k.urunId;
      const x = m.get(anahtar) ?? { kanal: s.kanal, urunId: k.urunId, adet: 0, indirimliAdet: 0, saticiIndirimi: 0, kanalIndirimi: 0, brut: 0, sonGun: '', sonAn: 0 };
      const satici = k.saticiIndirimi ?? 0;
      const platform = k.kanalIndirimi ?? 0;
      x.adet += k.adet;
      if (satici + platform > 0) x.indirimliAdet += k.adet;
      x.saticiIndirimi += satici;
      x.kanalIndirimi += platform;
      x.brut += k.tutar + satici + platform;
      if (an >= x.sonAn) { x.sonAn = an; x.sonGun = finansGunu(an); if (k.komisyonBp !== undefined) x.sonKomisyonBp = k.komisyonBp; }
      m.set(anahtar, x);
    }
  }
  return [...m.values()].map(({ sonAn: _, ...x }) => x).sort((a, b) => b.saticiIndirimi + b.kanalIndirimi - a.saticiIndirimi - a.kanalIndirimi);
}

/** Trendyol'da müşteri, kanal fiyatından düşük görüyor mu (panelde aktif bir kampanya var demektir; kimin karşıladığı servisten gelmez) */
export function gorunenIndirim(e: { kanalFiyat?: number; gorunenFiyat?: number } | undefined): { fiyat: number; indirim: number } | undefined {
  if (!e?.gorunenFiyat || !e.kanalFiyat || e.kanalFiyat - e.gorunenFiyat < 0.5) return undefined;
  return { fiyat: Math.round(e.gorunenFiyat * 100), indirim: Math.round((e.kanalFiyat - e.gorunenFiyat) * 100) };
}

/* ───────────── Ürün + kanal: normal ve kampanyalı tahmin (Fiyat tablosu, Kampanya ekranı, Toplu Excel aynı hesabı kullanır) ───────────── */

type Girdi = Omit<HesapGirdisi, 'fiyat' | 'oranBp'> & { oranBp?: number };
/** Ürünün kanaldaki geçerli fiyatı (kuruş) ve kesinti girdileri. Fiyat tablosuyla aynı kurallar. */
export function kanalGirdisi(u: Urun, kanal: Kampanya['kanal'], f: Finans, a: EnvanterAyarlari): { bagli: boolean; fiyat?: number; girdi: Girdi } {
  const hb = f.hbUrunler[u.id];
  const tyIlan = a.kanallar.trendyol.ilanlar[u.id];
  const ortak = {
    urunKdv: tyIlan?.kdv ?? hb?.kdv ?? 20, desi: hb?.desi ?? tyIlan?.desi ?? 3,
    kargoFirmasi: f.hbAyar.kargoFirmasi || 'aras', maliyet: hb?.maliyet,
  };
  if (kanal === 'web') {
    return {
      bagli: u.durum === 'yayinda', fiyat: Math.round(u.fiyat * 100),
      girdi: { ...ortak, oranBp: f.onMuhasebe.posOranBp ?? 0, komisyonKdvDahil: false, islemBedeli: f.onMuhasebe.posSabit ?? 0, hizmetBedeli: 0, stopajBp: 0 },
    };
  }
  const e = a.kanallar[kanal].urunler[u.id];
  const bagli = Boolean(e?.kod && e.satista !== false);
  const tl = e?.ozelFiyat ?? (e?.kanalFiyat && e.kanalFiyat > 0 ? e.kanalFiyat : bagli ? kanalHedefFiyati(u, a.kanallar[kanal]).hedef : undefined);
  const girdi: Girdi = kanal === 'trendyol'
    ? { ...ortak, oranBp: e?.komisyonBp, komisyonKdvDahil: true, islemBedeli: 0, hizmetBedeli: 0, stopajBp: 100 }
    : {
      ...ortak, komisyonKdvDahil: false, islemBedeli: f.hbAyar.islemBedeli, hizmetBedeli: f.hbAyar.hizmetBedeli, stopajBp: f.hbAyar.stopajBp,
      oranBp: hb ? (hb.kategori === 'elle' ? hb.oranBp : hbKategori(hb.kategori)?.oranBp) : hbKategori(kategoriOnerisi(u.kategoriler))?.oranBp,
    };
  return { bagli, ...(tl ? { fiyat: Math.round(tl * 100) } : {}), girdi };
}

export type KampanyaOzeti = {
  fiyat: number; kampanyalar: Kampanya[]; sonuc: KampanyaSonucu;
  /** Trendyol vitrininde daha düşük görünen fiyat ve indirimi satıcı / Trendyol karşılarsa kâr */
  gorunen?: { fiyat: number; indirim: number; saticiKarsilarsa?: number; platformKarsilarsa?: number; tarih?: string };
};
/** Bugünkü kampanyalarla tek ürün özeti; kanalda fiyatı olmayan ürün için undefined. */
export function kampanyaOzeti(u: Urun, kanal: Kampanya['kanal'], f: Finans, a: EnvanterAyarlari, gun = finansGunu()): KampanyaOzeti | undefined {
  const { fiyat, girdi } = kanalGirdisi(u, kanal, f, a);
  if (!fiyat) return undefined;
  const kampanyalar = urunKampanyalari(f, kanal, u.id, gun);
  // Sitedeki "sepette indirim" ürün kartında tanımlıdır; satıcı karşılar
  if (kanal === 'web' && u.sepetteIndirim > 0) {
    kampanyalar.push({
      id: '00000000-0000-4000-8000-000000000000', kanal: 'web', ad: 'Sepette indirim (ürün kartı)', tur: 'sepet', indirimTur: 'yuzde', deger: Math.round(u.sepetteIndirim * 100),
      saticiPayiBp: 10_000, urunler: [u.id], bas: '2020-01-01', kapali: false, olusturma: '',
    });
  }
  const sonuc = kampanyaHesabi(fiyat, kampanyalar, girdi);
  const e = kanal === 'trendyol' ? a.kanallar.trendyol.urunler[u.id] : undefined;
  const g = gorunenIndirim(e);
  // Tanımlı kampanya zaten bu fiyatı açıklıyorsa tekrar uyarılmaz
  const gorunen = g && g.fiyat < sonuc.musteri - 50 ? (() => {
    const kar = (gelir: number) => girdi.oranBp === undefined || gelir <= 0 ? undefined : satisHesabi({ ...girdi, oranBp: girdi.oranBp, fiyat: gelir }).netKar;
    return { ...g, saticiKarsilarsa: kar(g.fiyat), platformKarsilarsa: kar(g.fiyat + g.indirim), ...(e?.gorunenFiyatTarih ? { tarih: e.gorunenFiyatTarih } : {}) };
  })() : undefined;
  return { fiyat, kampanyalar, sonuc, ...(gorunen ? { gorunen } : {}) };
}
