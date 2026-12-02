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
import type { Finans, FaturaKaydi } from './finans';
import { SIPARIS_DURUM_ADLARI, type Siparis } from './sema';
import { onayliSatis } from './yonetimRapor';

export type FaturaKanali = 'web' | 'trendyol' | 'hepsiburada';
export const FATURA_KANAL_ADLARI: Record<FaturaKanali, string> = { web: 'Web sitesi', ...KANALLAR };
/** Bireysel alıcının TCKN'si bilinmiyorsa e-Arşiv'de kullanılan genel numara */
export const GENEL_TCKN = '11111111111';
export const GIB_PORTAL = 'https://earsivportal.efatura.gov.tr/intragiris.html';

export type FaturaSatiri = {
  ad: string; adet: number; kdvOrani: number;
  /** kuruş */
  dahil: number; haric: number; kdv: number;
  /** TL, 4 haneye kadar (portal birim fiyatı KDV hariç ister) */
  birimHaric: number; birimDahil: number;
};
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
  /** Kanalın verdiği bilgi eksikse */
  eksikler: string[];
  fatura?: FaturaKaydi;
  web?: Siparis;
  py?: PazaryeriSiparisi;
};

const yuvarla4 = (n: number) => Math.round(n * 10_000) / 10_000;
export function satirHesapla(ad: string, adet: number, dahil: number, kdvOrani: number): FaturaSatiri {
  const haric = Math.round(dahil * 100 / (100 + kdvOrani));
  return {
    ad: ad.slice(0, 200), adet, kdvOrani, dahil, haric, kdv: dahil - haric,
    birimHaric: yuvarla4(haric / 100 / adet), birimDahil: yuvarla4(dahil / 100 / adet),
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

/** Ürünün KDV oranı: Trendyol ilanı → Hepsiburada ayarı → %20 (mutfak eşyası genel oran). */
export const kdvBulucu = (f: Finans, ayar?: EnvanterAyarlari) => (urunId?: string): number =>
  (urunId ? ayar?.kanallar.trendyol.ilanlar[urunId]?.kdv ?? f.hbUrunler[urunId]?.kdv : undefined) ?? 20;

/** Yuvarlama dışında bir fark kalırsa (eski/bozuk kayıt) satırlar düzeltilmez, uyarı gösterilir. */
const KURUS_TOLERANSI = 5;

/**
 * Web siparişinin fatura satırları. Kalem toplamı (k.toplam) set indirimi ve sepette indirim DÜŞÜLMÜŞ tutardır
 * (lib/fiyat.ts satirCozumle), yani müşterinin o satır için ödediğidir. İndirim burada ikinci kez düşülmez
 * (eskiden düşülüp fark ilk satıra yükleniyordu; satır tutarları ve karma KDV'de matrah yanlış çıkıyordu — denetim AUD-002).
 */
export function webFaturaSatirlari(s: Siparis, kdv: (id?: string) => number): { satirlar: FaturaSatiri[]; fark: number } {
  const satirlar = s.kalemler.map((k) => satirHesapla(
    k.ad + (k.sku ? ` (${k.sku})` : ''), k.adet, Math.round(k.toplam * 100), kdv(k.tip === 'urun' ? k.id : k.parcalar[0]?.urunId),
  ));
  if (s.kargo > 0) satirlar.push(satirHesapla('Kargo bedeli', 1, Math.round(s.kargo * 100), 20));
  // Portalda toplam müşterinin ödediğiyle aynı olmalı: yalnız birkaç kuruşluk yuvarlama farkı en büyük satıra yansıtılır
  const fark = Math.round(s.toplam * 100) - satirlar.reduce((t, x) => t + x.dahil, 0);
  if (fark && Math.abs(fark) <= KURUS_TOLERANSI && satirlar.length) {
    const en = satirlar.reduce((e, x, i) => (x.dahil > satirlar[e]!.dahil ? i : e), 0);
    const x = satirlar[en]!;
    satirlar[en] = satirHesapla(x.ad, x.adet, x.dahil + fark, x.kdvOrani);
    return { satirlar, fark: 0 };
  }
  return { satirlar, fark };
}

const sade = (s?: string) => (s ?? '').toLocaleLowerCase('tr').replace(/[^a-z0-9ığüşöç]/g, '');
const farkli = (a?: string, b?: string) => !!sade(a) && !!sade(b) && sade(a) !== sade(b);

function webAdayi(s: Siparis, kdv: (id?: string) => number): Omit<FaturaAdayi, 'fatura'> {
  const { satirlar, fark } = webFaturaSatirlari(s, kdv);
  const kurumsal = s.fatura.tip === 'kurumsal';
  const adres = s.fatura.adres || `${s.teslimat.adres} ${s.teslimat.ilce}/${s.teslimat.il}`;
  const eksikler: string[] = [];
  if (fark) eksikler.push(`satırların toplamı sipariş toplamından ${tlYaz(Math.abs(fark))} TL ${fark > 0 ? 'az' : 'fazla'}; faturayı kesmeden önce sipariş tutarını kontrol edin`);
  if (kurumsal && (!s.fatura.vno || !s.fatura.vd)) eksikler.push('kurumsal alıcının vergi dairesi / numarası');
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
    satirlar, toplam: toplamlar(satirlar), eksikler,
    aciklama: `alluluhome.com sipariş no: ${s.no}`,
    web: s,
  };
}

function pyAdayi(s: PazaryeriSiparisi, kdv: (id?: string) => number): Omit<FaturaAdayi, 'fatura'> {
  const kalemler = s.kalemler.filter((k) => SATIS_DURUMLARI.has(k.durum));
  const satirlar = kalemler.map((k) => satirHesapla(k.ad + (k.barkod ? ` (${k.barkod})` : ''), k.adet, k.tutar, kdv(k.urunId)));
  const fa: FaturaAlicisi = s.fatura ?? {};
  const kurumsal = Boolean(fa.vergiNo && fa.vergiNo.length === 10);
  const eksikler: string[] = [];
  if (!fa.adres) eksikler.push(`fatura adresi (${KANALLAR[s.kanal]} siparişinde gelmedi; satıcı panelinden bakın)`);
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
    satirlar, toplam: toplamlar(satirlar), eksikler,
    aciklama: `${KANALLAR[s.kanal]} sipariş no: ${s.siparisNo}${s.paketNo && s.paketNo !== s.siparisNo ? ` · paket no: ${s.paketNo}` : ''}`,
    py: s,
  };
}

/**
 * Faturası kesilmesi gereken (ve kesilmiş) siparişler.
 * Web: ödemesi onaylı, iptal/iade olmamış. Pazaryeri: satış sayılan kalemi olan, stok başlangıcından sonraki paketler.
 */
export function faturaAdaylari(f: Finans, web: Siparis[], pazaryeri: PazaryeriSiparisi[], ayar?: EnvanterAyarlari): FaturaAdayi[] {
  const kdv = kdvBulucu(f, ayar);
  const kayitlar = new Map(f.faturalar.filter((x) => !x.iptal).map((x) => [x.kanal + ':' + x.kayit, x]));
  const adaylar: FaturaAdayi[] = [];
  for (const s of web) {
    const kesilen = kayitlar.get('web:' + s.no);
    if (!onayliSatis(s) && !kesilen) continue;
    adaylar.push({ ...webAdayi(s, kdv), fatura: kesilen });
  }
  for (const s of pazaryeri) {
    const kesilen = kayitlar.get(s.kanal + ':' + s.id);
    const satis = s.kalemler.some((k) => SATIS_DURUMLARI.has(k.durum)) && s.durum !== 'onay-bekliyor';
    if (testKaydiMi(s) || (!kesilen && (!satis || s.stokDisi))) continue;
    adaylar.push({ ...pyAdayi(s, kdv), fatura: kesilen });
  }
  return adaylar.sort((a, b) => Number(!!a.fatura) - Number(!!b.fatura) || Date.parse(a.tarih) - Date.parse(b.tarih));
}

/** TL metni (portala yazılacak biçim, ör. 10.832,50) */
export const tlYaz = (kurus: number) => (kurus / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const sayiYaz = (tl: number) => tl.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
