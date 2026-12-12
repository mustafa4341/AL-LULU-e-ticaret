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
import { iadeEdildi } from './siparisAkisi';
import { GENEL_TCKN, duzeltmeUygula, icerikOzeti, taslakDurumu, taslakIcerigi, taslakKontrolleri, type TaslakDurumu, type TaslakKontrol } from './faturaTaslak';
import { tasiyiciBul, tasiyiciListesi } from './tasiyici';
import type { Tasiyici } from './finans';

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
  /**
   * KDV oranının kaynağı: siparis = sipariş anında kanalın bildirdiği · kayit = ürünün kanal kaydı · elle = taslakta doğrulandı ·
   * sabit = kargo hizmeti (%20) · varsayilan = hiçbir kaynakta yok, %20 GEÇİCİ yazıldı (onay engellenir)
   */
  kdvKaynak?: KdvKaynagi;
  /** Ürün kayıtları farklı oran veriyorsa (ör. Trendyol ilanı %10, Hepsiburada ayarı %20) — onay engellenir */
  kdvCeliski?: string;
  /** Satırın kalıcı anahtarı (KDV düzeltmesi bu anahtarla saklanır) */
  anahtar?: string;
  /** Ürün görseli için (taslak ekranı) */
  urunId?: string; kodlar?: (string | undefined)[];
  /** İndirimsiz satır tutarı ve indirimler (kuruş; yalnız gösterim — dahil zaten indirimli tutardır) */
  brut?: number; saticiIndirimi?: number; kanalIndirimi?: number;
};
export type KdvKaynagi = 'siparis' | 'kayit' | 'elle' | 'sabit' | 'varsayilan';
/** İnternet satışı fatura bilgileri (509 Sıra No'lu VUK GT): web adresi, ödeme, taşıyıcı ve gönderim */
export type InternetBilgisi = {
  webAdresi: string; odemeSekli: string; odemeTarihi?: string;
  /** Siparişte yazan kargo adı ve tablodan eşleşen taşıyıcı (eşleşmezse yok) */
  kargoAdi?: string; tasiyici?: Tasiyici; tasiyiciElle: boolean;
  /** Gerçek gönderim (kargoya verildiği gün) ve kullanıcının girdiği planlanan sevk günü ayrı tutulur */
  gonderimGercek?: string; gonderimPlanli?: string;
  /** GİB'de açık taslağı olan siparişte, aktarım anında sabitlenen gönderim bilgisi */
  gonderimSabit?: { gun?: string; tur?: 'gercek' | 'planli' };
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
  /** Onayı engelleyen eksik/hatalı bilgiler (taslak kontrollerinin "engel" olanları) */
  eksikler: string[];
  /** Fatura taslağı: kontroller, onay ve durum (bkz. lib/faturaTaslak.ts) */
  taslak: { kontroller: TaslakKontrol[]; ozet: string; durum: TaslakDurumu; kayit?: FaturaTaslakKaydi; duzeltildi: boolean };
  /** İnternet satışı bilgileri (web adresi, ödeme, taşıyıcı, gönderim) */
  internet: InternetBilgisi;
  /** Fatura kesildikten sonra iade/iptal: tür ve resmî belgenin henüz kaydedilip kaydedilmediği */
  iade?: { tur: 'tam' | 'kismi'; aciklama: string; belgeGerekli: boolean };
  fatura?: FaturaKaydi;
  web?: Siparis;
  py?: PazaryeriSiparisi;
};

const yuvarla4 = (n: number) => Math.round(n * 10_000) / 10_000;
type SatirEki = Pick<FaturaSatiri, 'kdvKaynak' | 'kdvCeliski' | 'anahtar' | 'urunId' | 'kodlar' | 'brut' | 'saticiIndirimi' | 'kanalIndirimi'>;
export function satirHesapla(ad: string, adet: number, dahil: number, kdvOrani: number, ek: SatirEki = {}): FaturaSatiri {
  const haric = Math.round(dahil * 100 / (100 + kdvOrani));
  return {
    ad: ad.slice(0, 200), adet, kdvOrani, dahil, haric, kdv: dahil - haric,
    birimHaric: yuvarla4(haric / 100 / adet), birimDahil: yuvarla4(dahil / 100 / adet), ...ek,
  };
}
export function toplamlar(satirlar: FaturaSatiri[]) {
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

/**
 * Ürünün KDV oranı ve kaynağı: Trendyol ilanı → Hepsiburada ayarı. Hiçbirinde yoksa %20 GEÇİCİ yazılır ve kaynak "varsayilan" olur
 * (fatura taslağı bu durumda onaylanamaz). İki kayıt farklı oran veriyorsa `celiski` döner (taslak onaylanamaz).
 */
export const kdvKaynakli = (f: Finans, ayar?: EnvanterAyarlari) => (urunId?: string): { oran: number; kaynak: KdvKaynagi; celiski?: string } => {
  const ty = urunId ? ayar?.kanallar.trendyol.ilanlar[urunId]?.kdv : undefined;
  const hb = urunId ? f.hbUrunler[urunId]?.kdv : undefined;
  const oran = ty ?? hb;
  if (oran === undefined) return { oran: 20, kaynak: 'varsayilan' };
  return { oran, kaynak: 'kayit', ...(ty !== undefined && hb !== undefined && ty !== hb ? { celiski: `Trendyol ilanında %${ty}, Hepsiburada ayarında %${hb}` } : {}) };
};
/** Ürünün KDV oranı: Trendyol ilanı → Hepsiburada ayarı → %20 (mutfak eşyası genel oran). */
export const kdvBulucu = (f: Finans, ayar?: EnvanterAyarlari) => (urunId?: string): number => kdvKaynakli(f, ayar)(urunId).oran;
type KdvBul = (urunId?: string) => { oran: number; kaynak: KdvKaynagi; celiski?: string };

/** Yuvarlama dışında bir fark kalırsa (eski/bozuk kayıt) satırlar düzeltilmez, uyarı gösterilir. */
const KURUS_TOLERANSI = 5;

/**
 * Web siparişinin fatura satırları. Kalem toplamı (k.toplam) set indirimi ve sepette indirim DÜŞÜLMÜŞ tutardır
 * (lib/fiyat.ts satirCozumle), yani müşterinin o satır için ödediğidir. İndirim burada ikinci kez düşülmez
 * (eskiden düşülüp fark ilk satıra yükleniyordu; satır tutarları ve karma KDV'de matrah yanlış çıkıyordu — denetim AUD-002).
 */
export function webFaturaSatirlari(s: Siparis, kdvHam: KdvBul | ((id?: string) => number)): { satirlar: FaturaSatiri[]; fark: number } {
  const kdv: KdvBul = (id) => { const r = kdvHam(id); return typeof r === 'number' ? { oran: r, kaynak: 'kayit' } : r; };
  const satirlar = s.kalemler.map((k, i) => {
    const urunId = k.tip === 'urun' ? k.id : k.parcalar[0]?.urunId;
    const { oran, kaynak, celiski } = kdv(urunId);
    const dahil = Math.round(k.toplam * 100);
    return satirHesapla(k.ad + (k.sku ? ` (${k.sku})` : ''), k.adet, dahil, oran, {
      kdvKaynak: kaynak, ...(celiski ? { kdvCeliski: celiski } : {}), anahtar: `w${i}:${k.id}`, urunId, kodlar: [k.sku],
      brut: Math.round(k.birimFiyat * k.adet * 100), saticiIndirimi: Math.round(k.birimFiyat * k.adet * 100) - dahil,
    });
  });
  if (s.kargo > 0) satirlar.push(satirHesapla('Kargo bedeli', 1, Math.round(s.kargo * 100), 20, { kdvKaynak: 'sabit', anahtar: 'kargo', brut: Math.round(s.kargo * 100) }));
  // Portalda toplam müşterinin ödediğiyle aynı olmalı: yalnız birkaç kuruşluk yuvarlama farkı en büyük satıra yansıtılır
  const fark = Math.round(s.toplam * 100) - satirlar.reduce((t, x) => t + x.dahil, 0);
  if (fark && Math.abs(fark) <= KURUS_TOLERANSI && satirlar.length) {
    const en = satirlar.reduce((e, x, i) => (x.dahil > satirlar[e]!.dahil ? i : e), 0);
    const x = satirlar[en]!;
    const { ad: _a, adet: _b, dahil: _c, kdvOrani: _d, haric: _e, kdv: _f, birimHaric: _g, birimDahil: _h, ...ek } = x;
    satirlar[en] = satirHesapla(x.ad, x.adet, x.dahil + fark, x.kdvOrani, { ...ek, saticiIndirimi: ek.saticiIndirimi !== undefined ? ek.saticiIndirimi - fark : undefined });
    return { satirlar, fark: 0 };
  }
  return { satirlar, fark };
}

const sade = (s?: string) => (s ?? '').toLocaleLowerCase('tr').replace(/[^a-z0-9ığüşöç]/g, '');
const farkli = (a?: string, b?: string) => !!sade(a) && !!sade(b) && sade(a) !== sade(b);

type HamAday = Omit<FaturaAdayi, 'fatura' | 'taslak' | 'internet' | 'iade'> & { webFarki?: number };

/**
 * Faturası kesilmiş siparişte sonradan iptal/iade oldu mu? Resmî belge (iade faturası, gider pusulası, iade bölümü) kaydı
 * fatura üzerinde yoksa "belge gerekli" döner. Satışın kârdan düşülmesi satış defterinde ayrıca (muhasebe düzeltmesi) yapılır.
 */
function iadeDurumu(h: HamAday, fatura: FaturaKaydi): FaturaAdayi['iade'] {
  let tur: 'tam' | 'kismi' | undefined; let aciklama = '';
  let iadeTutari = 0;
  if (h.web) {
    const s = h.web;
    const adet = s.kalemler.reduce((t, k) => t + (k.iadeAdet ?? 0), 0);
    if (s.durum === 'iptal' || iadeEdildi(s)) {
      tur = 'tam';
      iadeTutari = fatura.toplam;
      aciklama = s.durum === 'iptal' ? 'Sipariş fatura kesildikten sonra iptal edildi.' : 'Siparişin tamamı iade alındı.';
    } else if (adet > 0) {
      tur = 'kismi';
      iadeTutari = s.kalemler.reduce((t, k) => t + (k.iadeAdet ? Math.round((k.toplam * 100 * k.iadeAdet) / Math.max(1, k.adet)) : 0), 0);
      aciklama = `${adet} adet ürün iade alındı.`;
    }
  } else if (h.py) {
    const k = h.py.kalemler;
    // 06.12.2026: "teslim edilemedi" (müşteri kargoyu almadı, paket geri dönüyor) da satış değildir: kesilmiş faturaya belge gerekir
    const iptal = k.filter((x) => x.durum === 'iptal' || x.durum === 'iade' || x.durum === 'teslim-edilemedi');
    const kismiAdet = k.reduce((t, x) => t + (x.iadeAdet ?? 0), 0);
    if (iptal.length === k.length) {
      tur = 'tam';
      iadeTutari = fatura.toplam;
      aciklama = iptal.every((x) => x.durum === 'teslim-edilemedi')
        ? 'Müşteri kargoyu teslim almadı ve paket geri döndü. GİB’de fatura iptali tamamlandıysa işlemi kaydedin. İptal tamamlanmadıysa muhasebecinizin belirlediği iade veya düzeltme belgesini kaydedin.'
        : iptal.some((x) => x.durum === 'iade') ? 'Paketin tamamı iade edildi.' : 'Paket fatura kesildikten sonra iptal edildi.';
    } else if (kismiAdet > 0 || (iptal.length > 0 && fatura.toplam > h.toplam.genel + KURUS_TOLERANSI)) {
      // Fatura kesilmeden ÖNCE iptal edilmiş kalem zaten faturaya girmemiştir (fatura.toplam <= kalan satış): yanlış iade belgesi istenmez (STAB-01 §2)
      tur = 'kismi';
      const kalemIadeFarki = k.reduce((t, x) => t + (SATIS_DURUMLARI.has(x.durum) && x.iadeAdet ? Math.round((x.tutar * x.iadeAdet) / Math.max(1, x.adet)) : 0), 0);
      iadeTutari = Math.max(0, fatura.toplam - (h.toplam.genel - kalemIadeFarki));
      aciklama = `${iptal.length ? `${iptal.length} kalem iptal/iade` : ''}${iptal.length && kismiAdet ? ', ' : ''}${kismiAdet ? `${kismiAdet} adet kısmi iade` : ''}.`;
    }
  }
  if (!tur) return undefined;
  const tamKayitli = fatura.iadeIslemleri.some((x) => x.tur === 'tam');
  const tutarliKayitlar = fatura.iadeIslemleri.filter((x) => x.tutar !== undefined);
  const kayitli = tamKayitli || (tur === 'kismi' && fatura.iadeIslemleri.some((x) => x.tur === 'kismi') && (
    !tutarliKayitlar.length || iadeTutari <= 0 || tutarliKayitlar.reduce((t, x) => t + (x.tutar ?? 0), 0) + KURUS_TOLERANSI >= iadeTutari
  ));
  return { tur, aciklama, belgeGerekli: !kayitli };
}

function webAdayi(s: Siparis, kdv: KdvBul): HamAday {
  const { satirlar, fark } = webFaturaSatirlari(s, kdv);
  const kurumsal = s.fatura.tip === 'kurumsal';
  // Ayrı fatura adresi: açık adres, il ve ilçe ayrı alanlardan (04.12.2026 öncesi siparişlerde il/ilçe adres metninin içindedir)
  const ayri = !!s.fatura.adres;
  const adres = s.fatura.adres || `${s.teslimat.adres} ${s.teslimat.ilce}/${s.teslimat.il}`;
  return {
    anahtar: 'web:' + s.no, kanal: 'web', kayit: s.no, siparisNo: s.no, tarih: s.tarih,
    durumAdi: SIPARIS_DURUM_ADLARI[s.durum],
    alici: {
      tip: kurumsal ? 'kurumsal' : 'bireysel', ad: (ayri && s.fatura.ad) || `${s.musteri.ad} ${s.musteri.soyad}`.trim(),
      tckn: kurumsal ? undefined : GENEL_TCKN, tcknBilinmiyor: !kurumsal,
      firma: s.fatura.firma, vergiDairesi: s.fatura.vd, vergiNo: s.fatura.vno,
      // Ayrı fatura adresi yazıldıysa il/ilçe teslimattan alınmaz (adres metninin içindedir)
      adres, ...(ayri ? { ...(s.fatura.il ? { il: s.fatura.il } : {}), ...(s.fatura.ilce ? { ilce: s.fatura.ilce } : {}) } : { il: s.teslimat.il, ilce: s.teslimat.ilce }), eposta: s.musteri.eposta,
    },
    teslimat: { ad: `${s.musteri.ad} ${s.musteri.soyad}`.trim(), yer: `${s.teslimat.adres} · ${s.teslimat.ilce}/${s.teslimat.il}` },
    adresFarkli: ayri && (!sade(s.fatura.adres).startsWith(sade(s.teslimat.adres)) || (!!s.fatura.il && s.fatura.il !== s.teslimat.il) || (!!s.fatura.ad && sade(s.fatura.ad) !== sade(`${s.musteri.ad} ${s.musteri.soyad}`))),
    satirlar, toplam: toplamlar(satirlar), eksikler: [], webFarki: fark,
    aciklama: `alluluhome.com sipariş no: ${s.no}`,
    web: s,
  };
}

function pyAdayi(s: PazaryeriSiparisi, kdv: KdvBul): HamAday {
  const kalemler = s.kalemler.filter((k) => SATIS_DURUMLARI.has(k.durum));
  // KDV: sipariş anında kanalın bildirdiği oran (Trendyol vatRate) önceliklidir; yoksa ürünün kanal kaydı
  const satirlar = kalemler.map((k) => {
    const { oran, kaynak, celiski } = k.kdvOrani !== undefined ? { oran: k.kdvOrani, kaynak: 'siparis' as const, celiski: undefined } : kdv(k.urunId);
    return satirHesapla(k.ad + (k.barkod ? ` (${k.barkod})` : ''), k.adet, k.tutar, oran, {
      kdvKaynak: kaynak, ...(celiski ? { kdvCeliski: celiski } : {}), anahtar: 'p:' + (k.satirId ?? k.anahtar), urunId: k.urunId, kodlar: [k.barkod, k.stokKodu],
      brut: k.tutar + (k.saticiIndirimi ?? 0) + (k.kanalIndirimi ?? 0), saticiIndirimi: k.saticiIndirimi ?? 0, kanalIndirimi: k.kanalIndirimi ?? 0,
    });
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

// Biçimleyici bir kez kurulur (her çağrıda toLocaleDateString yeni Intl nesnesi kurar; 20.000 siparişte saniyeler sürüyordu)
const trGunBicim = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' });
const gun = (iso?: string) => {
  if (!iso) return undefined;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? trGunBicim.format(t) : 'Invalid Date';
};
const WEB_ADRESLERI: Record<FaturaKanali, string> = { web: 'alluluhome.com', trendyol: 'www.trendyol.com', hepsiburada: 'www.hepsiburada.com' };

/** İnternet satışı bilgileri: siparişin gerçek verisinden; taşıyıcı tablodan; eksikse boş kalır (uydurulmaz) */
function internetBilgisi(h: HamAday, kayit: FaturaTaslakKaydi | undefined, tasiyicilar: Tasiyici[]): InternetBilgisi {
  const d = kayit?.duzeltme ?? {};
  let odemeSekli: string; let odemeTarihi: string | undefined; let kargoAdi: string | undefined; let gonderimGercek: string | undefined;
  if (h.web) {
    const s = h.web;
    odemeSekli = s.paytr ? 'Kredi/banka kartı (sanal POS: PayTR)' : 'Havale/EFT';
    odemeTarihi = gun(s.gecmis.find((g) => g.durum === 'odendi')?.tarih ?? (s.paytr?.sonuc === 'odendi' ? s.tarih : undefined));
    kargoAdi = s.kargoFirma;
    gonderimGercek = gun(s.gecmis.find((g) => g.durum === 'kargoda')?.tarih);
  } else {
    const p = h.py!;
    // Müşterinin kanala hangi araçla ödediği (kart, cüzdan, kredi…) sipariş verisinde yok: varsayılmaz, yalnız aracı yazılır
    odemeSekli = `Ödeme aracısı: ${KANALLAR[p.kanal]}`;
    odemeTarihi = gun(p.tarih);
    kargoAdi = p.kargoFirma;
    gonderimGercek = gun(p.gecmis.find((g) => g.durum === 'kargoda')?.tarih);
  }
  const elle = d.tasiyiciKod ? tasiyicilar.find((t) => t.kod === d.tasiyiciKod) : undefined;
  return {
    webAdresi: WEB_ADRESLERI[h.kanal], odemeSekli, odemeTarihi, kargoAdi,
    tasiyici: elle ?? tasiyiciBul(tasiyicilar, kargoAdi), tasiyiciElle: !!elle,
    gonderimGercek, gonderimPlanli: d.planliGonderim,
    ...(kayit?.gib && kayit.gib.durum !== 'silindi' && kayit.onay?.icerik ? { gonderimSabit: { gun: kayit.onay.icerik.internet?.gonderimTarihi, tur: kayit.onay.icerik.internet?.gonderimTuru } } : {}),
  };
}

/** Elle doğrulanmış KDV oranlarını satırlara uygular (tutar aynı kalır, KDV hariç/KDV yeniden ayrılır) */
function kdvDuzelt(satirlar: FaturaSatiri[], kdv?: Record<string, number>): FaturaSatiri[] {
  if (!kdv || !Object.keys(kdv).length) return satirlar;
  return satirlar.map((x) => {
    const oran = x.anahtar ? kdv[x.anahtar] : undefined;
    if (oran === undefined || x.kdvKaynak === 'siparis' || x.kdvKaynak === 'sabit') return x;
    const { ad: _a, adet: _b, dahil: _c, kdvOrani: _d, haric: _e, kdv: _f, birimHaric: _g, birimDahil: _h, kdvCeliski: _i, ...ek } = x;
    return satirHesapla(x.ad, x.adet, x.dahil, oran, { ...ek, kdvKaynak: 'elle' });
  });
}

/** Ham adaya elle düzeltmeyi uygular, taslak kontrollerini, özetini ve durumunu ekler. */
function taslakla(h: HamAday, fatura: FaturaKaydi | undefined, kayit: FaturaTaslakKaydi | undefined, paketSayisi: number, simdi: number, tasiyicilar: Tasiyici[], isletmeEfatura?: boolean): FaturaAdayi {
  const { webFarki, ...ham } = h;
  const duzeltildi = !!kayit && Object.keys(kayit.duzeltme).length > 0;
  const a = { ...ham, fatura, internet: internetBilgisi(h, kayit, tasiyicilar), ...(fatura && !fatura.iptal ? { iade: iadeDurumu(h, fatura) } : {}) } as FaturaAdayi;
  if (kayit?.duzeltme.kdv) {
    a.satirlar = kdvDuzelt(ham.satirlar, kayit.duzeltme.kdv);
    a.toplam = toplamlar(a.satirlar);
  }
  // Düzeltme yoksa da uygulanır: maskeli/bozuk TCKN "bilinmiyor" sayılır (genel numara), uydurulmaz
  a.alici = duzeltmeUygula(ham.alici, kayit?.duzeltme ?? {});
  if (duzeltildi) a.adresFarkli = adresFarkliHesapla({ ...h, alici: a.alici });
  const kontroller = taslakKontrolleri(a, { paketSayisi, webFarki, simdi, kanalTutarTeyidi: kayit?.duzeltme.kanalTutarTeyidi, efatura: kayit?.duzeltme.efatura, isletmeEfatura });
  let hesaplananOzet: string | undefined;
  const ozetAl = () => (hesaplananOzet ??= icerikOzeti(taslakIcerigi(a)));
  const durum = taslakDurumu(a, kontroller, kayit, kayit?.onay ? ozetAl() : '');
  a.taslak = {
    kontroller,
    get ozet() { return ozetAl(); },
    durum,
    kayit,
    duzeltildi,
  };
  a.eksikler = kontroller.filter((x) => x.seviye === 'engel').map((x) => x.mesaj);
  return a;
}

/**
 * Faturası kesilmesi gereken (ve kesilmiş) siparişler; her biri için fatura taslağı ve kontrolleri.
 * Web: ödemesi onaylı, iptal/iade olmamış (ödenmemiş havale listeye girmez). Pazaryeri: satış sayılan kalemi olan, stok başlangıcından sonraki paketler.
 */
export function faturaAdaylari(f: Finans, web: Siparis[], pazaryeri: PazaryeriSiparisi[], ayar?: EnvanterAyarlari, simdi = Date.now()): FaturaAdayi[] {
  const kdv = kdvKaynakli(f, ayar);
  const tasiyicilar = tasiyiciListesi(f);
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
    .map(({ h, fatura }) => taslakla(h, fatura, taslaklar.get(h.anahtar), h.py ? paketler.get(h.kanal + ':' + h.siparisNo) ?? 1 : 1, simdi, tasiyicilar, f.faturaAyar?.efaturaKullanicisi))
    .sort((a, b) => Number(!!a.fatura) - Number(!!b.fatura) || Date.parse(a.tarih) - Date.parse(b.tarih));
}

/** TL metni (portala yazılacak biçim, ör. 10.832,50) */
export const tlYaz = (kurus: number) => (kurus / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const sayiYaz = (tl: number) => tl.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
