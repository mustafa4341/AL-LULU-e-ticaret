/**
 * Fatura merkezi — web, Trendyol ve Hepsiburada siparişlerinin faturası tek listede.
 *
 * Faturayı mağaza sahibi GİB e-Arşiv Portalı'nda (earsivportal.efatura.gov.tr) elle keser. Bu dosya her sipariş için
 * portala yazılacak alıcı ve satır bilgilerini hazırlar: KDV dahil satış tutarından KDV hariç tutar ve KDV ayrılır.
 * 1.1.2026'dan beri e-Fatura/e-Arşiv'e geçmemiş mükellefler tüm faturaları GİB portalından e-Arşiv olarak düzenler
 * (basit usul ve işletme hesabı için 1.1.2027). Kağıt fatura yalnız bu istisnada geçerlidir.
 */
import type { EnvanterAyarlari, FaturaAlicisi, PazaryeriSiparisi } from './pazaryeri';
import { KANALLAR, PY_DURUM_ADLARI, SATIS_DURUMLARI, testKaydiMi } from './pazaryeri';
import type { Finans, FaturaKaydi, FaturaTaslakKaydi } from './finans';
import { SIPARIS_DURUM_ADLARI, type Siparis } from './sema';
import { onayliSatis } from './yonetimRapor';
import { GENEL_TCKN, duzeltmeUygula, icerikOzeti, taslakDurumu, taslakIcerigi, taslakKontrolleri, type TaslakDurumu, type TaslakKontrol } from './faturaTaslak';

export type FaturaKanali = 'web' | 'trendyol' | 'hepsiburada';
export const FATURA_KANAL_ADLARI: Record<FaturaKanali, string> = { web: 'Web sitesi', ...KANALLAR };
export { GENEL_TCKN };
export const GIB_PORTAL = 'https://earsivportal.efatura.gov.tr/intragiris.html';

export type FaturaSatiri = {
  ad: string; adet: number; kdvOrani: number;
  /** kuruş */
  dahil: number; haric: number; kdv: number;
  /** TL, 4 haneye kadar (portal birim fiyatı KDV hariç ister) */
  birimHaric: number; birimDahil: number;
  /** KDV oranının kaynağı: siparis = sipariş anında kanalın bildirdiği · kayit = ürünün kanal kaydı · varsayilan = %20 varsayıldı */
  kdvKaynak?: KdvKaynagi;
  /** Ürün görseli için (taslak ekranı) */
  urunId?: string; kodlar?: (string | undefined)[];
};
export type KdvKaynagi = 'siparis' | 'kayit' | 'varsayilan';
export type FaturaAdayi = {
  anahtar: string; kanal: FaturaKanali; kayit: string; siparisNo: string; paketNo?: string;
  tarih: string; durumAdi: string;
  alici: { tip: 'bireysel' | 'kurumsal'; ad: string; tckn?: string; firma?: string; vergiDairesi?: string; vergiNo?: string; adres: string; il?: string; ilce?: string; eposta?: string; tcknBilinmiyor: boolean };
  /** Kargo etiketine yazılan teslimat bilgisi (fatura adresinden ayrı tutulur) */
  teslimat: { ad?: string; yer?: string };
  /** Fatura adresi ya da alıcısı teslimattan farklı (ekranda uyarılır) */
  adresFarkli: boolean;
  satirlar: FaturaSatiri[];
  toplam: { matrah: number; kdv: number; genel: number; oranlar: { oran: number; matrah: number; kdv: number }[] };
  aciklama: string;
  /** Onayı engelleyen eksik/hatalı bilgiler (taslak kontrollerinin "engel" olanları) */
  eksikler: string[];
  /** Fatura taslağı: kontroller, onay ve durum (bkz. lib/faturaTaslak.ts) */
  taslak: { kontroller: TaslakKontrol[]; ozet: string; durum: TaslakDurumu; kayit?: FaturaTaslakKaydi; duzeltildi: boolean };
  fatura?: FaturaKaydi;
  web?: Siparis;
  py?: PazaryeriSiparisi;
};

const yuvarla4 = (n: number) => Math.round(n * 10_000) / 10_000;
export function satirHesapla(ad: string, adet: number, dahil: number, kdvOrani: number, ek: Pick<FaturaSatiri, 'kdvKaynak' | 'urunId' | 'kodlar'> = {}): FaturaSatiri {
  const haric = Math.round(dahil * 100 / (100 + kdvOrani));
  return {
    ad: ad.slice(0, 200), adet, kdvOrani, dahil, haric, kdv: dahil - haric,
    birimHaric: yuvarla4(haric / 100 / adet), birimDahil: yuvarla4(dahil / 100 / adet), ...ek,
  };
}
function toplamlar(satirlar: FaturaSatiri[]) {
  const oran = new Map<number, { oran: number; matrah: number; kdv: number }>();
  for (const s of satirlar) {
    const o = oran.get(s.kdvOrani) ?? { oran: s.kdvOrani, matrah: 0, kdv: 0 };
    o.matrah += s.haric; o.kdv += s.kdv;
    oran.set(s.kdvOrani, o);
  }
  return {
    matrah: satirlar.reduce((t, s) => t + s.haric, 0), kdv: satirlar.reduce((t, s) => t + s.kdv, 0),
    genel: satirlar.reduce((t, s) => t + s.dahil, 0), oranlar: [...oran.values()].sort((a, b) => b.oran - a.oran),
  };
}

/** Ürünün KDV oranı ve kaynağı: Trendyol ilanı → Hepsiburada ayarı → %20 (mutfak eşyası genel oran, "varsayilan"). */
export const kdvKaynakli = (f: Finans, ayar?: EnvanterAyarlari) => (urunId?: string): { oran: number; kaynak: KdvKaynagi } => {
  const oran = urunId ? ayar?.kanallar.trendyol.ilanlar[urunId]?.kdv ?? f.hbUrunler[urunId]?.kdv : undefined;
  return oran === undefined ? { oran: 20, kaynak: 'varsayilan' } : { oran, kaynak: 'kayit' };
};
/** Ürünün KDV oranı: Trendyol ilanı → Hepsiburada ayarı → %20 (mutfak eşyası genel oran). */
export const kdvBulucu = (f: Finans, ayar?: EnvanterAyarlari) => (urunId?: string): number => kdvKaynakli(f, ayar)(urunId).oran;
type KdvBul = (urunId?: string) => { oran: number; kaynak: KdvKaynagi };

/** Yuvarlama dışında bir fark kalırsa (eski/bozuk kayıt) satırlar düzeltilmez, uyarı gösterilir. */
const KURUS_TOLERANSI = 5;

/**
 * Web siparişinin fatura satırları. Kalem toplamı (k.toplam) set indirimi ve sepette indirim DÜŞÜLMÜŞ tutardır
 * (lib/fiyat.ts satirCozumle), yani müşterinin o satır için ödediğidir. İndirim burada ikinci kez düşülmez
 * (eskiden düşülüp fark ilk satıra yükleniyordu; satır tutarları ve karma KDV'de matrah yanlış çıkıyordu — denetim AUD-002).
 */
export function webFaturaSatirlari(s: Siparis, kdvHam: KdvBul | ((id?: string) => number)): { satirlar: FaturaSatiri[]; fark: number } {
  const kdv: KdvBul = (id) => { const r = kdvHam(id); return typeof r === 'number' ? { oran: r, kaynak: 'kayit' } : r; };
  const satirlar = s.kalemler.map((k) => {
    const urunId = k.tip === 'urun' ? k.id : k.parcalar[0]?.urunId;
    const { oran, kaynak } = kdv(urunId);
    return satirHesapla(k.ad + (k.sku ? ` (${k.sku})` : ''), k.adet, Math.round(k.toplam * 100), oran, { kdvKaynak: kaynak, urunId, kodlar: [k.sku] });
  });
  if (s.kargo > 0) satirlar.push(satirHesapla('Kargo bedeli', 1, Math.round(s.kargo * 100), 20));
  // Portalda toplam müşterinin ödediğiyle aynı olmalı: yalnız birkaç kuruşluk yuvarlama farkı en büyük satıra yansıtılır
  const fark = Math.round(s.toplam * 100) - satirlar.reduce((t, x) => t + x.dahil, 0);
  if (fark && Math.abs(fark) <= KURUS_TOLERANSI && satirlar.length) {
    const en = satirlar.reduce((e, x, i) => (x.dahil > satirlar[e]!.dahil ? i : e), 0);
    const x = satirlar[en]!;
    satirlar[en] = satirHesapla(x.ad, x.adet, x.dahil + fark, x.kdvOrani, { kdvKaynak: x.kdvKaynak, urunId: x.urunId, kodlar: x.kodlar });
    return { satirlar, fark: 0 };
  }
  return { satirlar, fark };
}

const sade = (s?: string) => (s ?? '').toLocaleLowerCase('tr').replace(/[^a-z0-9ığüşöç]/g, '');
const farkli = (a?: string, b?: string) => !!sade(a) && !!sade(b) && sade(a) !== sade(b);

type HamAday = Omit<FaturaAdayi, 'fatura' | 'taslak'> & { webFarki?: number };

function webAdayi(s: Siparis, kdv: KdvBul): HamAday {
  const { satirlar, fark } = webFaturaSatirlari(s, kdv);
  const kurumsal = s.fatura.tip === 'kurumsal';
  const adres = s.fatura.adres || `${s.teslimat.adres} ${s.teslimat.ilce}/${s.teslimat.il}`;
  return {
    anahtar: 'web:' + s.no, kanal: 'web', kayit: s.no, siparisNo: s.no, tarih: s.tarih,
    durumAdi: SIPARIS_DURUM_ADLARI[s.durum],
    alici: {
      tip: kurumsal ? 'kurumsal' : 'bireysel', ad: `${s.musteri.ad} ${s.musteri.soyad}`.trim(),
      tckn: kurumsal ? undefined : GENEL_TCKN, tcknBilinmiyor: !kurumsal,
      firma: s.fatura.firma, vergiDairesi: s.fatura.vd, vergiNo: s.fatura.vno,
      // Ayrı fatura adresi yazıldıysa il/ilçe teslimattan alınmaz (adres metninin içindedir)
      adres, ...(s.fatura.adres ? {} : { il: s.teslimat.il, ilce: s.teslimat.ilce }), eposta: s.musteri.eposta,
    },
    teslimat: { ad: `${s.musteri.ad} ${s.musteri.soyad}`.trim(), yer: `${s.teslimat.adres} · ${s.teslimat.ilce}/${s.teslimat.il}` },
    adresFarkli: !!s.fatura.adres && !sade(s.fatura.adres).startsWith(sade(s.teslimat.adres)),
    satirlar, toplam: toplamlar(satirlar), eksikler: [], webFarki: fark,
    aciklama: `alluluhome.com sipariş no: ${s.no}`,
    web: s,
  };
}

function pyAdayi(s: PazaryeriSiparisi, kdv: KdvBul): HamAday {
  const kalemler = s.kalemler.filter((k) => SATIS_DURUMLARI.has(k.durum));
  // KDV: sipariş anında kanalın bildirdiği oran (Trendyol vatRate) önceliklidir; yoksa ürünün kanal kaydı
  const satirlar = kalemler.map((k) => {
    const { oran, kaynak } = k.kdvOrani !== undefined ? { oran: k.kdvOrani, kaynak: 'siparis' as const } : kdv(k.urunId);
    return satirHesapla(k.ad + (k.barkod ? ` (${k.barkod})` : ''), k.adet, k.tutar, oran, { kdvKaynak: kaynak, urunId: k.urunId, kodlar: [k.barkod, k.stokKodu] });
  });
  const fa: FaturaAlicisi = s.fatura ?? {};
  const kurumsal = Boolean(fa.vergiNo && fa.vergiNo.length === 10);
  return {
    anahtar: s.kanal + ':' + s.id, kanal: s.kanal, kayit: s.id, siparisNo: s.siparisNo, paketNo: s.paketNo, tarih: s.tarih,
    durumAdi: PY_DURUM_ADLARI[s.durum],
    alici: {
      tip: kurumsal ? 'kurumsal' : 'bireysel', ad: fa.ad ?? s.musteri ?? '',
      tckn: kurumsal ? undefined : fa.tckn || GENEL_TCKN, tcknBilinmiyor: !kurumsal && !fa.tckn,
      firma: fa.firma, vergiDairesi: fa.vergiDairesi, vergiNo: fa.vergiNo,
      // Fatura adresi geldiyse il/ilçe de yalnız fatura adresinden; teslimat iliyle karışmaz
      adres: fa.adres ?? '', ...(fa.adres ? { il: fa.il, ilce: fa.ilce } : { il: fa.il ?? s.il, ilce: fa.ilce ?? s.ilce }), eposta: fa.eposta,
    },
    teslimat: { ad: s.musteri, yer: [s.ilce, s.il].filter(Boolean).join(' / ') || undefined },
    adresFarkli: farkli(fa.il, s.il) || farkli(fa.ilce, s.ilce) || farkli(fa.ad, s.musteri),
    satirlar, toplam: toplamlar(satirlar), eksikler: [],
    aciklama: `${KANALLAR[s.kanal]} sipariş no: ${s.siparisNo}${s.paketNo && s.paketNo !== s.siparisNo ? ` · paket no: ${s.paketNo}` : ''}`,
    py: s,
  };
}

/**
 * Faturası kesilmesi gereken (ve kesilmiş) siparişler.
 * Web: ödemesi onaylı, iptal/iade olmamış. Pazaryeri: satış sayılan kalemi olan, stok başlangıcından sonraki paketler.
 */
/** Elle düzeltilmiş alıcıyla "adresler farklı" bilgisini yeniden hesaplar */
function adresFarkliHesapla(a: HamAday): boolean {
  if (a.web) {
    const fa = a.alici.adres;
    return !!fa && !sade(fa).startsWith(sade(a.web.teslimat.adres)) && sade(fa) !== sade(`${a.web.teslimat.adres} ${a.web.teslimat.ilce}/${a.web.teslimat.il}`);
  }
  if (a.py) return farkli(a.alici.il, a.py.il) || farkli(a.alici.ilce, a.py.ilce) || farkli(a.alici.ad, a.py.musteri);
  return a.adresFarkli;
}

/** Ham adaya elle düzeltmeyi uygular, taslak kontrollerini, özetini ve durumunu ekler. */
function taslakla(h: HamAday, fatura: FaturaKaydi | undefined, kayit: FaturaTaslakKaydi | undefined, paketSayisi: number, simdi: number): FaturaAdayi {
  const { webFarki, ...ham } = h;
  const duzeltildi = !!kayit && Object.keys(kayit.duzeltme).length > 0;
  const a = { ...ham, fatura } as FaturaAdayi;
  // Düzeltme yoksa da uygulanır: maskeli/bozuk TCKN "bilinmiyor" sayılır (genel numara), uydurulmaz
  a.alici = duzeltmeUygula(ham.alici, kayit?.duzeltme ?? {});
  if (duzeltildi) a.adresFarkli = adresFarkliHesapla({ ...h, alici: a.alici });
  const kontroller = taslakKontrolleri(a, { paketSayisi, webFarki, simdi });
  const ozet = icerikOzeti(taslakIcerigi(a));
  a.taslak = { kontroller, ozet, durum: taslakDurumu(a, kontroller, kayit, ozet), kayit, duzeltildi };
  a.eksikler = kontroller.filter((x) => x.seviye === 'engel').map((x) => x.mesaj);
  return a;
}

/**
 * Faturası kesilmesi gereken (ve kesilmiş) siparişler; her biri için fatura taslağı ve kontrolleri.
 * Web: ödemesi onaylı, iptal/iade olmamış (ödenmemiş havale listeye girmez). Pazaryeri: satış sayılan kalemi olan, stok başlangıcından sonraki paketler.
 */
export function faturaAdaylari(f: Finans, web: Siparis[], pazaryeri: PazaryeriSiparisi[], ayar?: EnvanterAyarlari, simdi = Date.now()): FaturaAdayi[] {
  const kdv = kdvKaynakli(f, ayar);
  const kayitlar = new Map(f.faturalar.filter((x) => !x.iptal).map((x) => [x.kanal + ':' + x.kayit, x]));
  const taslaklar = new Map((f.faturaTaslaklari ?? []).map((x) => [x.anahtar, x]));
  const hamlar: { h: HamAday; fatura?: FaturaKaydi }[] = [];
  for (const s of web) {
    const kesilen = kayitlar.get('web:' + s.no);
    if (!onayliSatis(s) && !kesilen) continue;
    hamlar.push({ h: webAdayi(s, kdv), fatura: kesilen });
  }
  for (const s of pazaryeri) {
    const kesilen = kayitlar.get(s.kanal + ':' + s.id);
    const satis = s.kalemler.some((k) => SATIS_DURUMLARI.has(k.durum)) && s.durum !== 'onay-bekliyor';
    if (testKaydiMi(s) || (!kesilen && (!satis || s.stokDisi))) continue;
    hamlar.push({ h: pyAdayi(s, kdv), fatura: kesilen });
  }
  const paketler = new Map<string, number>();
  for (const { h } of hamlar) if (h.py) paketler.set(h.kanal + ':' + h.siparisNo, (paketler.get(h.kanal + ':' + h.siparisNo) ?? 0) + 1);
  return hamlar
    .map(({ h, fatura }) => taslakla(h, fatura, taslaklar.get(h.anahtar), h.py ? paketler.get(h.kanal + ':' + h.siparisNo) ?? 1 : 1, simdi))
    .sort((a, b) => Number(!!a.fatura) - Number(!!b.fatura) || Date.parse(a.tarih) - Date.parse(b.tarih));
}

/** TL metni (portala yazılacak biçim, ör. 10.832,50) */
export const tlYaz = (kurus: number) => (kurus / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const sayiYaz = (tl: number) => tl.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
