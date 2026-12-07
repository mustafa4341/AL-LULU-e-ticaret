import { KARGO_ACIK_SINIR, KARGO_SON_DESI, KARGO_TABLOSU, KARGO_TABLO_TARIHI } from './hepsiburadaKargoTablosu';
import { musteriKargoUcreti } from './fiyat';

/**
 * Hepsiburada satış hesabı. Kaynaklar (kullanıcının Hepsiburada'dan indirdiği belgeler):
 *  - EK.4 Kategori bazlı komisyon oranları (V13): "Tüm komisyonlar listeleme fiyatı üzerinden +KDV olarak hesaplanacaktır."
 *  - Kargo desi/fiyat tablosu, 05.10.2026'dan itibaren, KDV hariç.
 *  - Hepsiburada Platform Kılavuzu: gecikme, tedarik edememe ve yanlış gönderim ceza tabloları.
 * İşlem bedeli ve hizmet bedeli bu belgelerde yok; sözleşmedeki tutar elle girilir ya da
 * muhasebe servisinden gelen gerçek kayıtların ortalaması kullanılır.
 * Tüm tutarlar kuruş (tam sayı).
 */

export const HIZMET_KDV = 20;
export { KARGO_TABLO_TARIHI };

export type HbKategori = { kod: string; ad: string; kapsam: string; oranBp: number };

/** EK.4 tablosundan ev ürünleriyle ilgili satırlar. oranBp: 1800 = %18,00 (KDV hariç). Vade hepsinde "Teslimat +24 iş günü". */
export const HB_KATEGORILER: HbKategori[] = [
  { kod: 'zuccaciye', ad: 'Züccaciye › Sofra & Mutfak Gereçleri', kapsam: 'Tencere, tava, düdüklü tencere, yemek takımı, çatal-kaşık-bıçak takımı, çaydanlık, pratik ev gereçleri', oranBp: 1800 },
  { kod: 'sda-mutfak', ad: 'SDA › Mutfak Gereçleri & Pişirme-Hazırlama', kapsam: 'Elektrikli: blender, doğrayıcı/rondo, kahve-çay makinesi, elektrikli tencere/tava, fritöz, mikser', oranBp: 1300 },
  { kod: 'sda-endustriyel', ad: 'SDA › Endüstriyel Mutfak, Mutfak Tartıları', kapsam: 'Endüstriyel mutfak ürün ve gereçleri, mutfak tartıları', oranBp: 1500 },
  { kod: 'sda-aksesuar', ad: 'SDA › Aksesuar, Yedek Parça', kapsam: 'Elektrikli mutfak aleti yedek parça ve aksesuarları, süpürge aksesuarları', oranBp: 1800 },
  { kod: 'ev-temizlik', ad: 'Ev Bakım ve Temizlik', kapsam: 'Deterjan, yüzey temizleyici, mop ve temizlik setleri, kağıt havlu, peçete, kullan at ürünler', oranBp: 1500 },
  { kod: 'tekstil-banyo', ad: 'Ev Tekstili › Banyo Tekstili', kapsam: 'Bornoz setleri, banyo klozet takımları, havlular', oranBp: 1800 },
  { kod: 'tekstil-mutfak', ad: 'Ev Tekstili › Mutfak Tekstil', kapsam: 'Mutfak tekstili, masa örtüleri, fırın eldivenleri, runner', oranBp: 1800 },
  { kod: 'tekstil-yatak', ad: 'Ev Tekstili › Yatak Odası Tekstili', kapsam: 'Nevresim, yastık, yorgan, perde, battaniye, dekoratif kırlent', oranBp: 1800 },
  { kod: 'tekstil-hali', ad: 'Ev Tekstili › Halı & Kilim', kapsam: 'Halı, kilim, yer paspasları, yolluklar', oranBp: 1800 },
  { kod: 'mobilya-dekorasyon', ad: 'Mobilya › Dekorasyon', kapsam: 'Dekorasyon, tekstil saklama ürünleri', oranBp: 2200 },
  { kod: 'mobilya-ev', ad: 'Mobilya › Ev Mobilya', kapsam: 'Mobilya, sandalye, koltuk, tabure', oranBp: 1800 },
  { kod: 'yapi-banyo', ad: 'Yapı Market › Banyo & Ev Gereçleri', kapsam: 'Batarya, musluk, duş sistemleri, vitrifiye, duşa kabin', oranBp: 1500 },
  { kod: 'yapi-banyo-aksesuar', ad: 'Yapı Market › Banyo Dolap, Banyo Aksesuar', kapsam: 'Banyo dolabı ve banyo aksesuarları', oranBp: 1600 },
  { kod: 'yapi-aydinlatma', ad: 'Yapı Market › Aydınlatma Ürünleri', kapsam: 'Avize, aplik, lambader, masa lambası, gece lambası', oranBp: 1800 },
  { kod: 'bahce-mangal', ad: 'Bahçe › Mangal / Barbekü', kapsam: 'Mangal, barbekü, mangal aksesuarları, piknik seti', oranBp: 1500 },
];

/** Sitedeki kategori → Hepsiburada kategorisi için başlangıç önerisi. Kesin oran satıcı panelindeki üründe görünür. */
const SITE_KATEGORI_ONERISI: Record<string, string> = {
  'duduklu-tencere': 'zuccaciye', tencere: 'zuccaciye', tava: 'zuccaciye', aksesuar: 'zuccaciye',
  sofra: 'zuccaciye', 'mutfak-aletleri': 'zuccaciye', temizlik: 'ev-temizlik',
};
export const kategoriOnerisi = (siteKategorileri: string[]) =>
  siteKategorileri.map((k) => SITE_KATEGORI_ONERISI[k]).find(Boolean) ?? 'zuccaciye';
export const hbKategori = (kod: string) => HB_KATEGORILER.find((k) => k.kod === kod);

export const KARGO_FIRMALARI = KARGO_TABLOSU.map(({ kod, ad }) => ({ kod, ad }));

/** Kanalın verdiği kargo firması adından tablo kodu: "DHL eCommerce Marketplace" → dhl, "hepsiJET" → hepsijet. Bilinmiyorsa undefined. */
export const kargoKodu = (ad?: string) => {
  const temiz = (ad ?? '').toLocaleLowerCase('tr').replace(/[^a-z]/g, '');
  if (!temiz) return undefined;
  return KARGO_FIRMALARI.find((k) => k.kod === temiz)?.kod ?? KARGO_FIRMALARI.find((k) => {
    const kAd = k.ad.toLocaleLowerCase('tr').replace(/[^a-z]/g, '');
    return kAd.startsWith(temiz) || temiz.startsWith(k.kod);
  })?.kod;
};

/**
 * Fiyat/kâr hesabında kanalın kargo firması (03.12.2026): önce o kanaldaki EN SON gerçek gönderinin firması
 * (Trendyol'da DHL eCommerce, Hepsiburada'da hepsiJET), yoksa panel ayarı. Eskiden fiyat ekranı iki kanalı da
 * "HB kargo firması" ayarıyla (Aras) hesaplıyordu; sipariş kârı ise gerçek firmayla — aynı ürünün kârı iki ekranda farklı çıkıyordu.
 */
export function kanalKargoFirmasi(
  kanal: 'web' | 'trendyol' | 'hepsiburada',
  sonFirmalar: Partial<Record<'trendyol' | 'hepsiburada', string>>,
  ayar: { hbKargoFirmasi?: string; tyKargoFirmasi?: string; webKargoFirmasi?: string },
): string {
  if (kanal === 'web') return ayar.webKargoFirmasi || ayar.hbKargoFirmasi || 'aras';
  const ad = sonFirmalar[kanal] ?? '';
  // Trendyol Express yalnız Trendyol tarifesinde var (HB belgesinde yok)
  if (kanal === 'trendyol' && /^trendyol\s*express/i.test(ad.trim())) return 'tex';
  const gercek = kargoKodu(ad);
  if (gercek) return gercek;
  // Gönderi yoksa: Trendyol'da işletmenin anlaşmalı firması DHL eCommerce (sahibin beyanı, 03.12.2026); HB'de panel ayarı
  return kanal === 'trendyol' ? (ayar.tyKargoFirmasi || 'dhl') : (ayar.hbKargoFirmasi || 'aras');
}
export const kargoFirmaAdi = (kod: string) => KARGO_FIRMALARI.find((k) => k.kod === kod)?.ad ?? (kod === 'tex' ? 'Trendyol Express' : kod);

/** Desi tam sayıya yukarı yuvarlanır (tablo tam sayı desi). */
export const desiYuvarla = (desi: number) => Math.max(0, Math.ceil(desi - 1e-9));

/** Kargo ücreti, kuruş, KDV hariç. Tabloda olmayan firma/desi için undefined. */
export function kargoUcreti(firma: string, desi: number): number | undefined {
  const satir = KARGO_TABLOSU.find((k) => k.kod === firma);
  const d = desiYuvarla(desi);
  if (!satir || !Number.isFinite(desi) || d > KARGO_SON_DESI) return undefined;
  if (d < satir.acik.length) return satir.acik[d];
  if (satir.son === undefined) return undefined; // hepsiJET 60 desi üstünü taşımıyor
  const a = satir.acik[KARGO_ACIK_SINIR]!;
  const aralik = KARGO_SON_DESI - KARGO_ACIK_SINIR;
  const pay = a * aralik + (d - KARGO_ACIK_SINIR) * (satir.son - a);
  const tahmin = Math.floor((2 * pay + aralik) / (2 * aralik));
  const fark = satir.fark ? '-0+'.indexOf(satir.fark[d - KARGO_ACIK_SINIR]!) - 1 : 0;
  return tahmin + fark;
}
/** Satış gününde geçerli kargo ücreti (QA-01 P1-07): mevcut tablo yalnız KARGO_TABLO_TARIHI ve sonrası için geçerlidir. */
export function kargoUcretiTarihli(firma: string, desi: number, satisGunu?: string): number | undefined {
  if (satisGunu && satisGunu < KARGO_TABLO_TARIHI) return undefined;
  return kargoUcreti(firma, desi);
}
export const kargoUstSiniri = (firma: string) => {
  const satir = KARGO_TABLOSU.find((k) => k.kod === firma);
  return satir ? (satir.son === undefined ? satir.acik.length - 1 : KARGO_SON_DESI) : 0;
};

/** Platform kılavuzu ceza tabloları (TL, ürün/sipariş bedeline göre). */
const basamak = (tablo: [number, number][], ust: number) => (tutarKurus: number) => {
  const tl = tutarKurus / 100;
  return 100 * (tablo.find(([sinir]) => tl <= sinir)?.[1] ?? ust);
};
export const CEZALAR = {
  gecikme: { ad: 'Geç kargoya verme / takip kodunu girmeme', hesap: basamak([[50, 10], [200, 20], [1000, 50], [6000, 150]], 300) },
  iptal: { ad: 'Tedarik edememe (stok yok, iptal)', hesap: basamak([[50, 10], [100, 30], [200, 50], [1000, 100], [3000, 300], [6000, 600], [10000, 1000], [20000, 1500]], 2000) },
  yanlis: { ad: 'Yanlış/eksik/kusurlu ürün, faturasız gönderim, alıcıyı arama', hesap: basamak([[50, 10], [200, 20], [1000, 50], [6000, 150]], 400) },
} as const;

export type HesapGirdisi = {
  fiyat: number;          // müşterinin ödediği, KDV dahil
  oranBp: number;         // komisyon oranı (1800 = %18)
  /** Trendyol komisyonu KDV dahildir (true); Hepsiburada komisyonu +KDV hesaplanır (false, varsayılan). */
  komisyonKdvDahil?: boolean;
  urunKdv: number;        // ürünün KDV oranı (%)
  desi: number;
  kargoFirmasi: string;
  islemBedeli: number;    // sipariş başına, KDV hariç
  hizmetBedeli: number;   // ürün başına, KDV hariç
  /** Hepsiburada PaymentServiceCostReflection: KDV hariç satış üzerinden baz puan (80 = %0,80) + %20 hizmet KDV'si */
  odemeHizmetBp?: number;
  stopajBp: number;       // e-ticaret stopajı, KDV hariç satış üzerinden (100 = %1)
  maliyet?: number;       // ürün alış maliyeti, KDV hariç
  /** Kargo ücreti (KDV hariç) merkezi tarifeden (kargoTarife) verildiyse o kullanılır; yoksa HB belgesi tablosu */
  kargoNet?: number;
  /** Paketleme maliyeti, KDV hariç (pazaryeri kesmez; hesaba yatandan düşmez, kârdan düşer) */
  paketleme?: number;
  /** Satış tutarına bağlı kargo (Trendyol baremi): verilirse satisHesabi kargoyu fiyatla buradan alır (kirilmalar ile birlikte verilir) */
  kargoFn?: (fiyat: number) => number | undefined;
  /**
   * Web: müşterinin ayrıca ödediği kargo (KDV dahil kuruş) ve ücretsiz kargo sınırı (kuruş). Sınırın altında bu tutar satış
   * gelirine ve PayTR tabanına eklenir (OPT-01; kural fiyat.ts musteriKargoUcreti). Kargo KDV'si malın KDV oranını izler (KDVK 24/c).
   */
  musteriKargo?: { ucret: number; esik: number };
  /** Kesintilerde KDV yok (PayTR vergi durumu doğrulanmadı / BSMV): hesaba yatan hesabında KDV eklenmez; net kâr değişmez */
  kesintiKdvsiz?: boolean;
  /**
   * Kargo ya da müşteri kargosunun değiştiği fiyat sınırları (KDV dahil kuruş; Trendyol barem bantları). Web ücretsiz kargo
   * sınırı musteriKargo'dan kendiliğinden eklenir. Başabaş/hedef fiyat bu aralıkların her birinde ayrı bulunur.
   */
  kirilmalar?: number[];
};

export function satisHesabi(g: HesapGirdisi) {
  const kdvEkle = (kurus: number) => g.kesintiKdvsiz ? 0 : Math.round(kurus * HIZMET_KDV / 100);
  // Web: sınırın altında müşteri kargoyu ayrıca öder; gelir ve PayTR kesintisi bu tahsilat üzerinden (sepetHesapla ile aynı kural)
  const musteriKargo = g.musteriKargo ? musteriKargoUcreti(g.fiyat, { ucret: g.musteriKargo.ucret, ucretsizEsik: g.musteriKargo.esik }) : 0;
  const tahsilat = g.fiyat + musteriKargo;
  const kdvHaricSatis = Math.round(tahsilat * 100 / (100 + g.urunKdv));
  const satisKdv = tahsilat - kdvHaricSatis;
  const hamKomisyon = Math.round(tahsilat * g.oranBp / 10_000);
  const komisyonNet = g.komisyonKdvDahil ? Math.round(hamKomisyon * 100 / (100 + HIZMET_KDV)) : hamKomisyon;
  const komisyonKdv = g.komisyonKdvDahil ? (g.kesintiKdvsiz ? 0 : hamKomisyon - komisyonNet) : kdvEkle(komisyonNet);
  const kargo = g.kargoFn?.(g.fiyat) ?? g.kargoNet ?? kargoUcreti(g.kargoFirmasi, g.desi);
  const kargoNet = kargo ?? 0;
  const paketleme = g.paketleme ?? 0;
  const odemeNet = g.odemeHizmetBp ? Math.round(kdvHaricSatis * g.odemeHizmetBp / 10_000) : 0;
  const kalemler = [
    { ad: 'Komisyon', net: komisyonNet, kdv: komisyonKdv },
    { ad: 'Kargo', net: kargoNet, kdv: kdvEkle(kargoNet) },
    { ad: 'İşlem bedeli', net: g.islemBedeli, kdv: kdvEkle(g.islemBedeli) },
    { ad: 'Hizmet bedeli', net: g.hizmetBedeli, kdv: kdvEkle(g.hizmetBedeli) },
    ...(odemeNet > 0 ? [{ ad: 'Ödeme hizmet bedeli', net: odemeNet, kdv: kdvEkle(odemeNet) }] : []),
  ];
  const kesintiNet = kalemler.reduce((t, k) => t + k.net, 0);
  const kesintiKdv = kalemler.reduce((t, k) => t + k.kdv, 0);
  const stopaj = Math.round(kdvHaricSatis * g.stopajBp / 10_000);
  const hesabaYatan = tahsilat - kesintiNet - kesintiKdv - stopaj;
  const netKar = g.maliyet === undefined || kargo === undefined ? undefined : kdvHaricSatis - kesintiNet - paketleme - g.maliyet;
  return {
    kdvHaricSatis, satisKdv, kalemler, kesintiNet, kesintiKdv, stopaj, hesabaYatan, netKar, paketleme, musteriKargo, tahsilat,
    kargoBulunamadi: kargo === undefined,
    marj: netKar === undefined || kdvHaricSatis <= 0 ? undefined : netKar / kdvHaricSatis,
    /** Devlete ödenecek KDV farkı (ürün alışındaki KDV hariç): satış KDV'si − kesintilerin KDV'si */
    kdvFarki: satisKdv - kesintiKdv,
    cezalar: (Object.keys(CEZALAR) as (keyof typeof CEZALAR)[]).map((k) => ({ ad: CEZALAR[k].ad, tutar: CEZALAR[k].hesap(g.fiyat) })),
  };
}

/** Fiyat aramasının üst sınırı (10 milyon TL, kuruş) */
const FIYAT_UST = 1_000_000_000;

export type FiyatAraligi = {
  /** Koşulu sağlayan en düşük tam lira fiyat (kuruş). Üstünde koşulu sağlamayan aralık olabilir (bkz. kayipAraliklari). */
  enDusuk?: number;
  /** Bu fiyat ve üstündeki HER fiyat koşulu sağlar (kuruş): "zararsız alt sınır" budur. */
  guvenliAlt?: number;
  /** enDusuk'ten yüksek ama koşulu sağlamayan aralıklar [başlangıç, bitiş) kuruş — ör. ücretsiz kargo sınırının hemen üstü */
  kayipAraliklari: [number, number][];
};

/**
 * Fiyat aralıkları çözücüsü (OPT-01, 06.12.2026). Kâr fiyatla birlikte artar; ancak web ücretsiz kargo sınırında müşteri kargosu
 * kalkar, Trendyol barem bantlarında kargo değişir — kâr bu sınırlarda DÜŞEBİLİR (tek formülle bulunan başabaş yanlıştı).
 * Her sınır aralığında koşulu sağlayan en düşük tam lira fiyat ikili aramayla, gerçek satisHesabi üzerinden bulunur.
 */
export function fiyatAraligiCoz(g: Omit<HesapGirdisi, 'fiyat'>, kosul: (h: ReturnType<typeof satisHesabi>) => boolean): FiyatAraligi {
  const sinirlar = [...new Set([...(g.kirilmalar ?? []), ...(g.musteriKargo ? [g.musteriKargo.esik] : [])])]
    .filter((x) => Number.isFinite(x) && x > 100 && x < FIYAT_UST).sort((a, b) => a - b);
  const baslar = [100, ...sinirlar];
  const bitisler = [...sinirlar, FIYAT_UST];
  const sagliyor = (fiyat: number) => kosul(satisHesabi({ ...g, fiyat }));
  const enAz = baslar.map((bas, i) => {
    let alt = Math.ceil(bas / 100);
    let ust = Math.ceil(bitisler[i]! / 100) - 1; // aralıktaki son tam lira
    if (ust < alt || !sagliyor(ust * 100)) return undefined;
    while (alt < ust) {
      const orta = Math.floor((alt + ust) / 2);
      if (sagliyor(orta * 100)) ust = orta; else alt = orta + 1;
    }
    return alt * 100;
  });
  const enDusuk = enAz.reduce<number | undefined>((m, x) => x === undefined ? m : m === undefined ? x : Math.min(m, x), undefined);
  let guvenliAlt: number | undefined;
  for (let i = baslar.length - 1; i >= 0; i--) {
    const m = enAz[i];
    if (m === undefined) break;
    guvenliAlt = m;
    if (m > Math.ceil(baslar[i]! / 100) * 100) break; // aralığın başı koşulu sağlamıyor: güvenli bölge burada başlar
  }
  const kayipAraliklari: [number, number][] = [];
  for (let i = 0; i < baslar.length; i++) {
    const bas = Math.ceil(baslar[i]! / 100) * 100;
    if (enDusuk === undefined || bas <= enDusuk || (guvenliAlt !== undefined && bas >= guvenliAlt)) continue;
    const m = enAz[i];
    if (m === undefined || m > bas) kayipAraliklari.push([bas, m ?? bitisler[i]!]);
  }
  return { enDusuk, guvenliAlt, kayipAraliklari };
}

/** Net kâr ≥ hedef koşulunun fiyat aralığı (maliyet ya da kargo tarifesi yoksa boş: zarar sınırı bilinemez) */
export function zararsizFiyat(g: Omit<HesapGirdisi, 'fiyat'>, hedefKar = 0): FiyatAraligi {
  if (g.maliyet === undefined) return { kayipAraliklari: [] };
  return fiyatAraligiCoz(g, (h) => h.netKar !== undefined && h.netKar >= hedefKar);
}

/**
 * Hedeflenen net kâr (KDV hariç) için gereken en düşük GÜVENLİ satış fiyatı (bu fiyat ve üstü hep hedefi tutturur).
 * Kargo ücreti tabloda yoksa fiyat hesaplanmaz (eskiden 0 TL sayılıp gerçekte zarar ettiren fiyat çıkıyordu — denetim AUD-024).
 */
export function hedefFiyat(g: Omit<HesapGirdisi, 'fiyat'>, hedefKar: number): number | undefined {
  return zararsizFiyat(g, hedefKar).guvenliAlt;
}

/** Hedef kâr marjına (net kâr / KDV hariç satış) ulaşan en düşük güvenli fiyat (tam lira). Ulaşılamıyorsa undefined. */
export function marjFiyati(g: Omit<HesapGirdisi, 'fiyat'>, marj: number): number | undefined {
  if (g.maliyet === undefined) return undefined;
  return fiyatAraligiCoz(g, (h) => h.marj !== undefined && h.marj >= marj).guvenliAlt;
}

/** Ortak girdi (oran bilinmeyebilir: kanal komisyonu okunmamış ürün) */
export type GirdiTabani = Omit<HesapGirdisi, 'fiyat' | 'oranBp'> & { oranBp?: number };
/** Tarayıcıya gönderilebilir girdi (OPT-01): fonksiyon olan kargoFn yerine her fiyat bandının başındaki kargo tutarı */
export type PaketliGirdi = Omit<GirdiTabani, 'kargoFn'> & { kargoBantlari?: [number, number | null][] };
export function girdiPaketle(g: GirdiTabani): PaketliGirdi {
  const { kargoFn, ...geri } = g;
  if (!kargoFn) return geri;
  const sinirlar = [...new Set([0, ...(g.kirilmalar ?? [])])].sort((a, b) => a - b);
  return { ...geri, kargoBantlari: sinirlar.map((s): [number, number | null] => [s, kargoFn(Math.max(s, 1)) ?? null]) };
}
/** girdiPaketle'nin tersi: tarayıcıdaki canlı kâr hesabı sunucuyla aynı satisHesabi'ni kullanır */
export function girdiAc(p: PaketliGirdi): GirdiTabani {
  const { kargoBantlari, ...geri } = p;
  if (!kargoBantlari?.length) return geri;
  return {
    ...geri,
    kargoFn: (fiyat: number) => {
      let net: number | undefined;
      for (const [s, n] of kargoBantlari) if (fiyat >= s) net = n ?? undefined;
      return net;
    },
  };
}

/** Hafta sonunu atlayarak iş günü ekler. Resmi tatiller dahil değildir (tatil varsa ödeme birkaç gün kayar). */
export function isGunuEkle(tarih: Date, gun: number) {
  const d = new Date(tarih);
  let kalan = gun;
  while (kalan > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const g = d.getUTCDay();
    if (g !== 0 && g !== 6) kalan--;
  }
  return d;
}
export const ODEME_VADESI_IS_GUNU = 24;
