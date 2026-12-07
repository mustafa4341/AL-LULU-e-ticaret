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
import { finansGunu, gonderiPaketlemesi, type Finans, type Kampanya } from './finans';
import { hbKategori, kanalKargoFirmasi, kategoriOnerisi, satisHesabi, type HesapGirdisi } from './hepsiburadaTarife';
import { kargoTahmini, tyHizmetBedeli } from './kargoTarife';
import { TY_BAREM_BANTLARI, TY_BAREM_DESI_SINIRI } from './trendyolKargoTablosu';
import { kanalHedefFiyati, type EnvanterAyarlari, type Kanal } from './pazaryeri';
import type { DefterKanali, DefterSatiri } from './satisDefteri';
import type { Urun, UrunSeti } from './sema';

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

/** Satıcının karşıladığı indirimin net kâra etkisi (yaklaşık): indirimsiz satılsaydı KDV hariç gelir artar, oransal komisyon da artardı. */
export function indirimKarEtkisi(r: Pick<DefterSatiri, 'kanal' | 'saticiIndirimi' | 'saticiGeliri' | 'kdvHaricGelir' | 'komisyon'>): number {
  if (r.saticiIndirimi <= 0 || r.saticiGeliri <= 0) return 0;
  const komisyonNet = r.kanal === 'web' ? 0 : (r.komisyon * 100) / 120;
  return Math.round((r.saticiIndirimi * (r.kdvHaricGelir - komisyonNet)) / r.saticiGeliri);
}

export type IndirimOlcumu = {
  kanal: DefterKanali; urunId: string; adet: number; indirimliAdet: number; saticiIndirimi: number; kanalIndirimi: number;
  /** Kârı hesaplanabilen indirimli / indirimsiz satışların net kârı ve adedi */
  indirimliKar: number; indirimliKarAdet: number; indirimsizKar: number; indirimsizKarAdet: number;
  /** Sizin indiriminiz olmasaydı toplam net kâr bu kadar yüksek olurdu (yaklaşık) */
  karEtkisi: number; adlar: string[]; sonGun: string;
};
/**
 * Satış defterinden (kesin/tahmini net kâr dahil) ürün + kanal başına indirim ölçümü: kaç satış indirimli, kim karşıladı,
 * indirimli ve indirimsiz satışların adet başı kârı. İndirim adları kanalın sipariş bildiriminden gelir.
 */
export function indirimOlcumu(defter: DefterSatiri[], adlar: ReadonlyMap<string, string[]> = new Map()): IndirimOlcumu[] {
  const m = new Map<string, IndirimOlcumu>();
  for (const r of defter) {
    if (r.tur !== 'satis' || !r.urunId) continue;
    const anahtar = r.kanal + '|' + r.urunId;
    const x = m.get(anahtar) ?? { kanal: r.kanal, urunId: r.urunId, adet: 0, indirimliAdet: 0, saticiIndirimi: 0, kanalIndirimi: 0, indirimliKar: 0, indirimliKarAdet: 0, indirimsizKar: 0, indirimsizKarAdet: 0, karEtkisi: 0, adlar: [], sonGun: '' };
    const indirimli = r.saticiIndirimi + r.kanalIndirimi > 0;
    x.adet += r.adet;
    if (indirimli) {
      x.indirimliAdet += r.adet; x.saticiIndirimi += r.saticiIndirimi; x.kanalIndirimi += r.kanalIndirimi; x.karEtkisi += indirimKarEtkisi(r);
      if (r.gun > x.sonGun) x.sonGun = r.gun;
      for (const ad of adlar.get(r.kanal + ':' + r.siparisNo) ?? []) if (!x.adlar.includes(ad) && x.adlar.length < 6) x.adlar.push(ad);
    }
    if (r.netKar !== undefined) {
      if (indirimli) { x.indirimliKar += r.netKar; x.indirimliKarAdet += r.adet; } else { x.indirimsizKar += r.netKar; x.indirimsizKarAdet += r.adet; }
    }
    m.set(anahtar, x);
  }
  return [...m.values()].filter((x) => x.indirimliAdet > 0).sort((a, b) => b.saticiIndirimi + b.kanalIndirimi - a.saticiIndirimi - a.kanalIndirimi);
}

/** Tanımlı kampanyanın gerçekleşen sonucu: süresi içinde, kapsadığı ürünlerin o kanaldaki indirimli satışları */
export function kampanyaSonucu(k: Pick<Kampanya, 'kanal' | 'urunler' | 'bas' | 'son'>, defter: DefterSatiri[], bugun = finansGunu()) {
  const satirlar = defter.filter((r) => r.tur === 'satis' && r.kanal === k.kanal && r.urunId && kampanyaKapsar(k, k.kanal, r.urunId)
    && r.gun >= k.bas && r.gun <= (k.son ?? bugun) && r.saticiIndirimi + r.kanalIndirimi > 0);
  const karli = satirlar.filter((r) => r.netKar !== undefined);
  return {
    adet: satirlar.reduce((t, r) => t + r.adet, 0), indirim: satirlar.reduce((t, r) => t + r.saticiIndirimi + r.kanalIndirimi, 0),
    netKar: karli.reduce((t, r) => t + r.netKar!, 0), karliAdet: karli.reduce((t, r) => t + r.adet, 0),
    karEtkisi: satirlar.reduce((t, r) => t + indirimKarEtkisi(r), 0),
  };
}

/** Trendyol'da müşteri, kanal fiyatından düşük görüyor mu (panelde aktif bir kampanya var demektir; kimin karşıladığı servisten gelmez) */
export function gorunenIndirim(e: { kanalFiyat?: number; gorunenFiyat?: number } | undefined): { fiyat: number; indirim: number } | undefined {
  if (!e?.gorunenFiyat || !e.kanalFiyat || e.kanalFiyat - e.gorunenFiyat < 0.5) return undefined;
  return { fiyat: Math.round(e.gorunenFiyat * 100), indirim: Math.round((e.kanalFiyat - e.gorunenFiyat) * 100) };
}

/* ───────────── Ürün + kanal: normal ve kampanyalı tahmin (Fiyat tablosu, Kampanya ekranı, Toplu Excel aynı hesabı kullanır) ───────────── */

type Girdi = Omit<HesapGirdisi, 'fiyat' | 'oranBp'> & { oranBp?: number };
/** Kanalın son gerçek kargo firması adı (pazaryeriDepo.sonKargoFirmalari); verilmezse ayar (Trendyol'da DHL) kullanılır */
export type KargoFirmalari = Partial<Record<'trendyol' | 'hepsiburada', string>>;

/**
 * Kanal + desi için kargo girdisi (merkezi tarife, 03.12.2026): Trendyol kendi tarifesi ve baremi (satış tutarıyla),
 * HB belgesi, web doğrulanmamış tahmin. Başabaş/hedef fiyat baremsiz desi ücretiyle (temkinli) hesaplanır.
 */
export function kanalKargoGirdisi(kanal: Kampanya['kanal'], desi: number, f: Finans, firmalar: KargoFirmalari = {}) {
  const ayar = { hbKargoFirmasi: f.hbAyar.kargoFirmasi, tyKargoFirmasi: f.onMuhasebe.tyKargoFirmasi, webKargoFirmasi: f.onMuhasebe.webKargoFirmasi };
  const firma = kanalKargoFirmasi(kanal, firmalar, ayar);
  const kanalT = kanal === 'web' ? 'web' : kanal;
  return {
    kargoFirmasi: firma,
    kargoNet: kargoTahmini({ kanal: kanalT, firma, desi }).net,
    // Trendyol baremi: kargo satış tutarıyla değişir; bant sınırları başabaş çözücüsüne verilir (OPT-01)
    ...(kanal === 'trendyol' ? {
      kargoFn: (fiyat: number) => kargoTahmini({ kanal: 'trendyol', firma, desi, tutar: fiyat }).net,
      ...(desi <= TY_BAREM_DESI_SINIRI ? { kirilmalar: TY_BAREM_BANTLARI.flatMap((b) => [b.alt, b.ust]) } : {}),
    } : {}),
  };
}

/** Web müşteri kargo kuralı (mağaza ayarı, TL): ücret ve ücretsiz kargo sınırı */
export type WebKargoKurali = { ucret: number; ucretsizEsik: number };
/** Kayıt öncesi kontrol için ekrandaki (henüz kaydedilmemiş) değerler: maliyet/desi/oran değişikliği hesaba hemen yansır */
export type GirdiDegisikligi = { maliyet?: number; desi?: number; oranBp?: number; kdv?: number };
/** PayTR kesintisinin kâr girdisi: oran KDV dahilse kâra KDV hariç yazılır, KDV hariç ise +KDV; doğrulanmamış/BSMV'de tamamı gider (posMaliyeti ile aynı kural) */
export function webPosGirdisi(f: Finans) {
  const vergi = f.onMuhasebe.posVergi;
  const sabit = f.onMuhasebe.posSabit ?? 0;
  return {
    oranBp: f.onMuhasebe.posOranBp ?? 0,
    komisyonKdvDahil: vergi === 'kdv-dahil',
    islemBedeli: vergi === 'kdv-dahil' ? Math.round((sabit * 100) / 120) : sabit,
    kesintiKdvsiz: vergi !== 'kdv-dahil' && vergi !== 'kdv-haric',
    hizmetBedeli: 0, stopajBp: 0,
  };
}
const paketlemeNet = (f: Finans, dahil?: number) => dahil === undefined ? 0 : Math.round((dahil * 100) / (100 + (f.onMuhasebe.paketlemeKdvOrani ?? 20)));

/**
 * Ürünün kanaldaki geçerli fiyatı (kuruş) ve kesinti girdileri — TÜM fiyat/kâr ekranlarının ORTAK girdisi (OPT-01): Fiyatlandırma
 * tablosu, kayıt öncesi zarar kilidi, HB hesaplayıcı, Kampanya ekranı, Toplu Excel ve otomatik fiyat gönderimi aynı kurallarla
 * (alış maliyeti, KDV, kanalın gerçek kargo firması ve güncel tarifesi, paketleme, komisyon, PayTR, hizmet bedeli, web müşteri kargosu).
 * `webKargo` verilmezse web hesabına müşteri kargo geliri eklenmez (eski çağrılar); fiyat ekranları her zaman verir.
 */
export function kanalGirdisi(
  u: Urun, kanal: Kampanya['kanal'], f: Finans, a: EnvanterAyarlari, firmalar: KargoFirmalari = {},
  webKargo?: WebKargoKurali, degisiklik: GirdiDegisikligi = {},
): { bagli: boolean; fiyat?: number; girdi: Girdi } {
  const hb = f.hbUrunler[u.id];
  const tyIlan = a.kanallar.trendyol.ilanlar[u.id];
  const desi = degisiklik.desi ?? hb?.desi ?? tyIlan?.desi ?? 3;
  const ortak = {
    urunKdv: degisiklik.kdv ?? tyIlan?.kdv ?? hb?.kdv ?? 20, desi, maliyet: 'maliyet' in degisiklik ? degisiklik.maliyet : hb?.maliyet,
    paketleme: paketlemeNet(f, hb?.paketleme),
    ...kanalKargoGirdisi(kanal, desi, f, firmalar),
  };
  if (kanal === 'web') {
    return {
      bagli: u.durum === 'yayinda', fiyat: Math.round(u.fiyat * 100),
      girdi: {
        ...ortak, ...webPosGirdisi(f),
        ...(webKargo ? { musteriKargo: { ucret: Math.round(webKargo.ucret * 100), esik: Math.round(webKargo.ucretsizEsik * 100) } } : {}),
      },
    };
  }
  const e = a.kanallar[kanal].urunler[u.id];
  const bagli = Boolean(e?.kod && e.satista !== false);
  const tl = e?.ozelFiyat ?? (e?.kanalFiyat && e.kanalFiyat > 0 ? e.kanalFiyat : bagli ? kanalHedefFiyati(u, a.kanallar[kanal]).hedef : undefined);
  const girdi: Girdi = kanal === 'trendyol'
    ? { ...ortak, oranBp: degisiklik.oranBp ?? e?.komisyonBp, komisyonKdvDahil: true, islemBedeli: 0, hizmetBedeli: tyHizmetBedeli(), stopajBp: 100 }
    : {
      ...ortak, komisyonKdvDahil: false, islemBedeli: f.hbAyar.islemBedeli, hizmetBedeli: f.hbAyar.hizmetBedeli, odemeHizmetBp: f.hbAyar.odemeHizmetBp, stopajBp: f.hbAyar.stopajBp,
      oranBp: degisiklik.oranBp ?? (hb ? (hb.kategori === 'elle' ? hb.oranBp : hbKategori(hb.kategori)?.oranBp) : hbKategori(kategoriOnerisi(u.kategoriler))?.oranBp),
    };
  return { bagli, ...(tl ? { fiyat: Math.round(tl * 100) } : {}), girdi };
}

/** Set ilanının kanaldaki kâr girdisi: maliyet ve desi toplam, komisyon parçaların en yükseği (ihtiyatlı). Eksik parça varsa maliyet/oran boş. */
export function setGirdisi(set: Pick<UrunSeti, 'kalemler'>, kanal: Kanal, f: Finans, a: EnvanterAyarlari, urunler: ReadonlyMap<string, Urun>, firmalar: KargoFirmalari = {}): Girdi {
  const g = set.kalemler.map((k) => ({ adet: k.adet, girdi: urunler.has(k.urunId) ? kanalGirdisi(urunler.get(k.urunId)!, kanal, f, a, firmalar).girdi : undefined }));
  const ilk = g.find((x) => x.girdi)?.girdi;
  const tam = g.every((x) => x.girdi);
  const oranlar = g.flatMap((x) => x.girdi?.oranBp === undefined ? [] : [x.girdi.oranBp]);
  const desi = g.reduce((t, x) => t + (x.girdi?.desi ?? 0) * x.adet, 0);
  // Set tek pakette gider: paketleme ortak koli kuralıyla (en büyüğü tam, diğerleri yarım — tahmin)
  const paket = gonderiPaketlemesi(set.kalemler.map((k) => ({ tutar: f.hbUrunler[k.urunId]?.paketleme, adet: k.adet })));
  return {
    urunKdv: Math.max(0, ...g.map((x) => x.girdi?.urunKdv ?? 20)), desi,
    ...kanalKargoGirdisi(kanal, desi, f, firmalar), paketleme: paketlemeNet(f, paket.tutar),
    komisyonKdvDahil: kanal === 'trendyol', islemBedeli: ilk?.islemBedeli ?? 0,
    hizmetBedeli: ilk?.hizmetBedeli ?? 0, ...(kanal === 'hepsiburada' ? { odemeHizmetBp: f.hbAyar.odemeHizmetBp } : {}), stopajBp: ilk?.stopajBp ?? 100,
    ...(tam && g.every((x) => x.girdi!.maliyet !== undefined) ? { maliyet: g.reduce((t, x) => t + x.girdi!.maliyet! * x.adet, 0) } : {}),
    ...(oranlar.length ? { oranBp: Math.max(...oranlar) } : {}),
  };
}

export type KampanyaOzeti = {
  fiyat: number; kampanyalar: Kampanya[]; sonuc: KampanyaSonucu;
  /** Trendyol vitrininde daha düşük görünen fiyat ve indirimi satıcı / Trendyol karşılarsa kâr */
  gorunen?: { fiyat: number; indirim: number; saticiKarsilarsa?: number; platformKarsilarsa?: number; tarih?: string };
};
/** Bugünkü kampanyalarla tek ürün özeti; kanalda fiyatı olmayan ürün için undefined. */
export function kampanyaOzeti(u: Urun, kanal: Kampanya['kanal'], f: Finans, a: EnvanterAyarlari, gun = finansGunu(), firmalar: KargoFirmalari = {}, webKargo?: WebKargoKurali): KampanyaOzeti | undefined {
  const { fiyat, girdi } = kanalGirdisi(u, kanal, f, a, firmalar, webKargo);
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
