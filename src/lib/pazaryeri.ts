/**
 * Pazaryeri (Trendyol, Hepsiburada) sipariş motoru — saf mantık, dosya/veritabanı/ağ erişimi YOK.
 *
 * Siparişler iki yoldan gelir, ikisi de aynı biçime ("GelenSiparis") çevrilir:
 *  1. Resmî API (ücretsiz; anahtarlar Vercel ortam değişkenlerinde) → trendyolPaketi / hepsiburadaSatirlari
 *  2. Satıcı panelinden indirilen Excel/CSV → sutunlariBul + tablodanSiparisler
 *
 * Sonra birlestir() mevcut kayıtlarla karşılaştırır ve stok planını çıkarır:
 *  • Aktif sipariş (onay bekleyen dahil, aşırı satışı önlemek için) stoktan BİR KEZ düşer.
 *  • İptal / bölünen paket → düşülen stok geri eklenir.
 *  • İade / teslim edilemedi → ürün depoya dönüp kontrol edilmeden stok artmaz; panel "stoğa al" ister.
 *  • Stok yetmiyorsa düşülebilen kadar düşer, eksik kısım "fazla satış" olarak işaretlenir.
 *  • Kanalın "stok başlangıç tarihinden" önceki siparişler yalnız listelenir, stoğu etkilemez
 *    (o güne kadarki satışlar mağaza sahibinin saydığı stokta zaten düşülmüş sayılır).
 * Aynı paket tekrar gelirse güncellenir; stok durumu kalem kalem saklandığı için iki kez düşülmez.
 */
import { z } from 'astro/zod';
import { bosIseVarsayilan } from './zodUyum';
import type { Magaza, Urun } from './sema';
import { urunGtin } from './urunKimlik';
import { SET_ON, setKalemleriniAc, setKoduMu } from './setKalem';

export const KANALLAR = { trendyol: 'Trendyol', hepsiburada: 'Hepsiburada' } as const;
export type Kanal = keyof typeof KANALLAR;
export const KANAL_LISTESI = Object.keys(KANALLAR) as Kanal[];
export const kanalMi = (v: unknown): v is Kanal => typeof v === 'string' && Object.hasOwn(KANALLAR, v);

export const PY_DURUMLAR = [
  'onay-bekliyor', 'yeni', 'hazirlaniyor', 'kargoda', 'teslim-edildi', 'iptal', 'bolundu', 'iade', 'teslim-edilemedi', 'bilinmiyor',
] as const;
export type PyDurum = (typeof PY_DURUMLAR)[number];
export const PY_DURUM_ADLARI: Record<PyDurum, string> = {
  'onay-bekliyor': 'Ödeme onayı bekliyor',
  yeni: 'Hazırlanacak',
  hazirlaniyor: 'Hazırlanıyor',
  kargoda: 'Kargoda',
  'teslim-edildi': 'Teslim edildi',
  iptal: 'İptal',
  bolundu: 'Paket bölündü',
  iade: 'İade',
  'teslim-edilemedi': 'Teslim alınmadı (kargo dönüyor)',
  bilinmiyor: 'Durum tanınmadı',
};
export const PY_DURUM_RENK: Record<PyDurum, 'yesil' | 'turuncu' | 'kirmizi' | 'gri'> = {
  'onay-bekliyor': 'gri', yeni: 'turuncu', hazirlaniyor: 'turuncu', kargoda: 'yesil', 'teslim-edildi': 'yesil',
  iptal: 'gri', bolundu: 'gri', iade: 'kirmizi', 'teslim-edilemedi': 'kirmizi', bilinmiyor: 'kirmizi',
};
/** Stoktan düşen durumlar. "bilinmiyor" da düşer: tanınmayan durumda stoğu fazla göstermek aşırı satışa yol açar. */
export const STOK_AKTIF = new Set<PyDurum>(['onay-bekliyor', 'yeni', 'hazirlaniyor', 'kargoda', 'teslim-edildi', 'bilinmiyor']);
/** Satış (ciro) sayılan durumlar */
export const SATIS_DURUMLARI = new Set<PyDurum>(['yeni', 'hazirlaniyor', 'kargoda', 'teslim-edildi', 'bilinmiyor']);
const GERI_EKLE = new Set<PyDurum>(['iptal', 'bolundu']);
const DONUS = new Set<PyDurum>(['iade', 'teslim-edilemedi']);
/** Paket durumu için aktif aşamaların sırası. */
const SIRA: PyDurum[] = ['bilinmiyor', 'onay-bekliyor', 'yeni', 'hazirlaniyor', 'kargoda', 'teslim-edildi'];

/* ---------------- Ortak yardımcılar ---------------- */

/** Türkçe karakterleri sadeleştirip yalnız harf-rakam bırakır: "Sipariş Tarihi" → "siparistarihi" */
export function normal(v: unknown): string {
  return String(v ?? '').toLocaleLowerCase('tr').normalize('NFD').replace(/\p{Diacritic}/gu, '')
    .replaceAll('ı', 'i').replace(/[^a-z0-9]/g, '');
}
/** Ürün kodu karşılaştırması: büyük/küçük harf, boşluk, tire ve eğik çizgi fark etmez */
export const kodNormal = (v: unknown) => String(v ?? '').trim().toUpperCase().replace(/[\s\-_/.]/g, '');

/** "1.299,90 TL", "1299.9", "₺12.999" → kuruş (tam sayı). Anlaşılmazsa undefined. */
export function kurusOku(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) : undefined;
  let s = String(v ?? '').replace(/[\s ₺]|TL|TRY/gi, '');
  if (!s) return undefined;
  const eksi = s.startsWith('-');
  s = s.replace(/^[-+]/, '');
  const virgul = s.lastIndexOf(','), nokta = s.lastIndexOf('.');
  if (virgul >= 0 && nokta >= 0) {
    s = virgul > nokta ? s.replaceAll('.', '').replace(',', '.') : s.replaceAll(',', '');
  } else if (virgul >= 0) {
    s = (s.match(/,/g)!.length > 1 ? s.replaceAll(',', '') : s.replace(',', '.'));
  } else if (nokta >= 0 && (s.match(/\./g)!.length > 1 || /^\d{1,3}\.\d{3}$/.test(s))) {
    s = s.replaceAll('.', ''); // 12.999 → binlik ayırıcı
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return undefined;
  const n = Math.round(Number(s) * 100);
  return eksi ? -n : n;
}

/** Kuruşu "1.299,90 TL" biçiminde yazar (tam liraysa kuruşsuz) */
export function kurusTL(k: number): string {
  const tam = k % 100 === 0;
  return new Intl.NumberFormat('tr-TR', { minimumFractionDigits: tam ? 0 : 2, maximumFractionDigits: 2 }).format(k / 100) + ' TL';
}

const IST = '+03:00'; // Türkiye 2016'dan beri yıl boyu UTC+3
const iki = (n: number) => String(n).padStart(2, '0');
/**
 * Tarih okur, ISO döndürür. Desteklenen: Excel seri sayısı (45980.6), "19.11.2026 14:32[:05]", "19/11/2026",
 * "2026-11-19 14:32", ISO (saat dilimli/dilimsiz — dilimsiz ise Türkiye saati), 13 haneli ms zaman damgası.
 */
export function tarihOku(v: unknown): string | undefined {
  const s = String(v ?? '').trim();
  if (!s) return undefined;
  let iso: string | undefined;
  const tr = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  const isoYerel = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/.exec(s);
  if (tr) iso = `${tr[3]}-${iki(+tr[2]!)}-${iki(+tr[1]!)}T${iki(+(tr[4] ?? 0))}:${tr[5] ?? '00'}:${tr[6] ?? '00'}${IST}`;
  else if (isoYerel) iso = `${isoYerel[1]}-${isoYerel[2]}-${isoYerel[3]}T${isoYerel[4] ?? '00'}:${isoYerel[5] ?? '00'}:${isoYerel[6] ?? '00'}${IST}`;
  else if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/.test(s)) iso = s;
  else if (/^\d{12,14}$/.test(s)) iso = new Date(Number(s)).toISOString();
  else if (/^\d{5}(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (n < 20000 || n > 90000) return undefined;
    // Excel seri günü: 1899-12-30'dan beri gün; ondalık kısım saat. Ekranda görünen Türkiye saatidir.
    const ms = Math.round((n - Math.floor(n)) * 864e5);
    const g = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 864e5 + ms);
    iso = `${g.getUTCFullYear()}-${iki(g.getUTCMonth() + 1)}-${iki(g.getUTCDate())}T${iki(g.getUTCHours())}:${iki(g.getUTCMinutes())}:${iki(g.getUTCSeconds())}${IST}`;
  }
  if (!iso) return undefined;
  const t = Date.parse(iso);
  if (!Number.isFinite(t) || t < Date.UTC(2015, 0, 1) || t > Date.now() + 400 * 864e5) return undefined;
  return new Date(t).toISOString();
}

/** Ham durum metni → ortak durum. Kanal önemli: Trendyol "UnPacked" = paket bölündü, Hepsiburada "Unpacked" = henüz paketlenmedi. */
export function durumCoz(ham: unknown, kanal: Kanal): PyDurum {
  const d = normal(ham);
  if (!d) return 'yeni';
  const var_ = (...k: string[]) => k.some((x) => d.includes(x));
  if (d === 'unpacked') return kanal === 'trendyol' ? 'bolundu' : 'yeni';
  if (var_('awaiting', 'verified', 'onaybek', 'odemebek', 'odemeonay', 'beklemede')) return 'onay-bekliyor';
  if (var_('bolun', 'split')) return 'bolundu';
  if (var_('cancel', 'iptal', 'unsupplied', 'tedarikedilemedi', 'rejected', 'reddedildi')) return 'iptal';
  if (var_('undelivered', 'teslimedilemedi', 'ulastirilamadi', 'teslimatbasarisiz')) return 'teslim-edilemedi';
  if (var_('return', 'iade', 'claim')) return 'iade';
  if (var_('kargoyateslim', 'kargoyaverildi', 'shipped', 'intransit', 'kargoda', 'dagitim', 'yolda', 'atcollectionpoint', 'teslimatnoktasi', 'transfer')) return 'kargoda';
  // Trendyol yeni paketleri "ReadyToShip" ile de bildiriyor (canlıda görüldü, 24.11.2026): hazırlanmayı bekleyen yeni sipariş.
  if (var_('hazirlanacak', 'paketlenecek', 'islemebekliyor', 'readytoship')) return 'yeni';
  if (d === 'packed' || d === 'package' || var_('kargoyaverilecek', 'kargoyahazir', 'packaged', 'paketlendi', 'picking', 'invoiced', 'faturalan', 'hazirlan', 'islemealin', 'toplan', 'preparing')) return 'hazirlaniyor';
  if (var_('delivered', 'teslimedildi', 'tamamlandi', 'completed')) return 'teslim-edildi';
  if (var_('created', 'yeni', 'open', 'olusturuldu', 'paketlenecek', 'onaylandi', 'approved', 'new')) return 'yeni';
  return 'bilinmiyor';
}

/** Veritabanı kimliğine uygun parça: harf, rakam, nokta, alt çizgi, tire (en fazla 80) */
export const kimlikParcasi = (v: unknown) => String(v ?? '').trim().replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
export function pazaryeriKimligi(kanal: Kanal, anahtar: string): string {
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(anahtar)) throw new Error('Pazaryeri sipariş veya paket numarası geçersiz.');
  return `${kanal}-${anahtar}`;
}

/* ---------------- Ortak sipariş biçimi ---------------- */

export interface GelenKalem {
  satirId?: string;
  barkod?: string;
  stokKodu?: string;
  ad: string;
  adet: number;
  /** Kalemin satıcının faturalayacağı tutarı (kuruş, indirim sonrası) */
  tutar: number;
  /** Kanalın kendi bütçesinden karşıladığı indirim (kuruş, kalem toplamı; ör. Trendyol kuponu / HB indirimi): satıcının gelirinden düşmez */
  kanalIndirimi?: number;
  /** Satıcının karşıladığı indirim (kuruş, kalem toplamı; satıcı panelinden tanımlanan kampanya) */
  saticiIndirimi?: number;
  /** Sipariş anında kanaldan gelen veya sabitlenen komisyon oranı (baz puan, ör. 1800 = %18) */
  komisyonBp?: number;
  /** Sipariş kaleminde doğrudan gönderilen komisyon tutarı (kuruş) */
  komisyonTutari?: number;
  /** Sipariş anındaki KDV oranı (%) */
  kdvOrani?: number;
  /** Sipariş anındaki birim desi */
  desi?: number;
  hamDurum?: string;
  /** Bu satır bir set ilanının parçasıdır (lib/setIlan.ts); ürün doğrudan bellidir, kodla eşlenmez */
  setParca?: { urunId: string; set: KalemSeti };
}
export interface GelenSiparis {
  kanal: Kanal;
  /** Kayıt anahtarı: Trendyol'da paket numarası, Hepsiburada'da sipariş numarası */
  anahtar: string;
  siparisNo: string;
  paketNo?: string;
  tarih: string;
  guncelleme?: string;
  asilPaketler?: string[];
  hamDurum: string;
  musteri?: string;
  il?: string;
  ilce?: string;
  kargoFirma?: string;
  kargoTakip?: string;
  sonKargoTarihi?: string;
  /** Paket toplamı (kuruş). Yoksa kalemlerin toplamı. */
  toplam?: number;
  kalemler: GelenKalem[];
  /** Fatura kesmek için alıcı bilgisi (kanalın verdiği kadarı) */
  fatura?: FaturaAlicisi;
  /** Kanalda pakete yüklenmiş faturanın bağlantısı (Trendyol invoiceLink: satıcı panelinden ya da API ile yüklenen) */
  faturaLink?: string;
  /** Kanal faturanın yüklü olduğunu bildiriyor ama bağlantı vermiyor (Hepsiburada hasInvoice) */
  faturaYuklu?: boolean;
  /** Pakette uygulanan indirimlerin adları ve tutarları (Trendyol discountDisplays: kupon, sepette indirim, kampanya) */
  indirimler?: { ad: string; tutar: number }[];
}

/** Faturadaki alıcı: bireyselde ad + TCKN (yoksa 11111111111), kurumsalda unvan + vergi dairesi/no */
export const FaturaAlicisiSema = z.object({
  ad: z.string().max(200).optional(),
  firma: z.string().max(200).optional(),
  vergiDairesi: z.string().max(120).optional(),
  vergiNo: z.string().max(20).optional(),
  tckn: z.string().max(11).optional(),
  adres: z.string().max(600).optional(),
  il: z.string().max(80).optional(),
  ilce: z.string().max(80).optional(),
  /** Trendyol'un siparişe özel (kriptolu) e-posta adresi: fatura PDF'i buraya da gönderilebilir */
  eposta: z.string().max(200).optional(),
});
export type FaturaAlicisi = z.infer<typeof FaturaAlicisiSema>;

const kalemStok = z.enum(['yok', 'dusuldu', 'geri-alindi', 'hasarli']);
/** Set ilanından ayrılmış parça: asıl set satırı (kanala bu kimlik/adetle dönülür) ve satış anındaki parça oranı */
export const KalemSetiSema = z.object({
  id: z.string().max(120), ad: z.string().max(200), kod: z.string().max(120), satirId: z.string().max(120),
  adet: z.number().int().min(1), parcaAdet: z.number().int().min(1),
});
export type KalemSeti = z.infer<typeof KalemSetiSema>;
/** Bir kalemin kısmi iadesi: fiziksel ürün sonucu ve müşteriye dönen para ayrı tutulur. */
export const KalemIadeSema = z.object({
  id: z.string().min(8).max(80),
  tarih: z.string(),
  adet: z.number().int().min(1),
  /** satilabilir: depoya döndü, satılabilir stoğa eklendi · hasarli: döndü, satılamaz (maliyeti zarar) */
  karar: z.enum(['satilabilir', 'hasarli']),
  /** Müşteriye dönen tutar (kuruş) ve ödeme iadesinin durumu; para hareketini panel yapmaz, yalnız kaydeder */
  paraIadesi: z.number().int().min(0).optional(),
  paraDurumu: z.enum(['bekliyor', 'yapildi']).default('bekliyor'),
  not: z.string().max(300).optional(),
  yapan: z.string().max(60).optional(),
});
export type KalemIadesi = z.infer<typeof KalemIadeSema>;
export const PazaryeriKalemSema = z.object({
  anahtar: z.string(),
  satirId: z.string().optional(),
  barkod: z.string().optional(),
  stokKodu: z.string().optional(),
  ad: z.string(),
  adet: z.number().int().min(1),
  tutar: z.number().int(),
  /** Kanalın karşıladığı indirim (kuruş). Satıcının geliri = tutar + kanalIndirimi (kâr hesabı bunu kullanır). */
  kanalIndirimi: z.number().int().min(0).optional(),
  /** Satıcının karşıladığı indirim (kuruş); tutar zaten bu indirim düşülmüş hâlidir */
  saticiIndirimi: z.number().int().min(0).optional(),
  /** Satış anında sabitlenen komisyon oranı (baz puan) — kural değişse de eski sipariş korunur */
  komisyonBp: z.number().int().min(0).max(6000).optional(),
  /**
   * Sabitlenen oranın kaynağı (QA-01 P0-02): kanal = sipariş kaleminde kanalın bildirdiği oran;
   * urun-orani = sipariş ilk 72 saat içinde aktarılırken ürünün o anki kanal oranı. Güncel oran sonradan eski siparişe yazılmaz.
   */
  komisyonKaynagi: z.enum(['kanal', 'urun-orani']).optional(),
  /** Oranın kaleme sabitlendiği an */
  komisyonAn: z.string().optional(),
  /** Sipariş kaleminde doğrudan bildirilen komisyon tutarı (kuruş) */
  komisyonTutari: z.number().int().min(0).optional(),
  /** Satış anında sabitlenen KDV oranı (%) */
  kdvOrani: z.number().int().min(0).max(20).optional(),
  /** Satış anında sabitlenen birim desi */
  desi: z.number().min(0).max(10_000).optional(),
  /** Çok adetli kalemde kısmi iade alınan toplam adet (0..adet) ve son iade işlem zamanı (QA-01 P1-02 / T11) */
  iadeAdet: z.number().int().min(0).optional(),
  iadeTarihi: z.string().optional(),
  /** Kısmi iade kayıtları (QA02 EK-04): her iade ayrı hareket; aynı `id` ikinci kez işlenmez */
  iadeler: z.array(KalemIadeSema).max(100).optional(),
  durum: z.enum(PY_DURUMLAR),
  hamDurum: z.string().optional(),
  urunId: z.string().optional(),
  set: KalemSetiSema.optional(),
  /** yok: stoğa dokunulmadı · dusuldu: stoktan düşüldü · geri-alindi: iptal/iade ile geri eklendi · hasarli: iade geldi, stoğa eklenmedi */
  stok: kalemStok.default('yok'),
  /** Şu an stoktan düşülmüş adet (geri eklenirken bu kadar eklenir) */
  dusulen: z.number().int().min(0).default(0),
  /** Stok yetmediği için düşülemeyen adet — aşırı satış uyarısı */
  eksik: z.number().int().min(0).default(0),
  donusKontrolu: z.boolean().optional(),
  /**
   * Kanaldaki iade talebinin (Trendyol claim) "kabul edildi" kaydı (06.12.2026). Trendyol iadeyi kabul edince paket durumu
   * "Delivered" kalabiliyor; kalem bu talep kimliğiyle "iade" sayılır ve sonraki sipariş eşitlemesi onu satışa geri çevirmez.
   */
  kanalIadeId: z.string().max(80).optional(),
});
export type PazaryeriKalem = z.infer<typeof PazaryeriKalemSema>;

export const PazaryeriSiparisSema = z.object({
  id: z.string(),
  kanal: z.enum(['trendyol', 'hepsiburada']),
  siparisNo: z.string(),
  paketNo: z.string().optional(),
  tarih: z.string(),
  durum: z.enum(PY_DURUMLAR),
  hamDurum: z.string().default(''),
  /**
   * Kaydın geldiği ortam (QA02-006): canli = canlı satıcı hesabı, test = SIT/stage hesabı. Alan eklenmeden önceki kayıtlarda
   * yoktur; nasıl okunacağı kayitOrtami() içinde. `hesap` satıcı hesabının kısa parmak izidir (kimliğin kendisi değil).
   */
  ortam: z.enum(['canli', 'test']).optional(),
  hesap: z.string().max(40).optional(),
  /** Kanal, doğrulanmış durumdan daha eski bir durum bildirdi; durum korundu, mutabakat bekliyor (QA02-010) */
  durumCakismasi: z.object({ gelen: z.string().max(120), tarih: z.string() }).optional(),
  musteri: z.string().optional(),
  il: z.string().optional(),
  ilce: z.string().optional(),
  kargoFirma: z.string().optional(),
  kargoTakip: z.string().optional(),
  sonKargoTarihi: z.string().optional(),
  toplam: z.number().int(),
  kalemler: z.array(PazaryeriKalemSema).min(1),
  kaynak: z.enum(['api', 'excel']),
  /** Kanalın stok başlangıç tarihinden önceki sipariş: yalnız listelenir */
  stokDisi: z.boolean().default(false),
  ilkAktarim: z.string(),
  sonAktarim: z.string(),
  kanalGuncelleme: z.string().optional(),
  not: z.string().max(1000).optional(),
  gecmis: z.array(z.object({ tarih: z.string(), durum: z.enum(PY_DURUMLAR), not: z.string().optional() })).default([]),
  fatura: FaturaAlicisiSema.optional(),
  /**
   * Kanalda bu pakete yüklenmiş fatura (Trendyol paketindeki invoiceLink). Fatura satıcı panelinden elle yüklense de dolar;
   * site bunu görünce faturayı kendi Fatura merkezine alır (bkz. lib/faturaKanaldan.ts).
   */
  kanalFatura: z.object({ link: z.string().max(1000), tarih: z.string() }).optional(),
  /** Kanalın "fatura yüklü" dediği ilk an (Hepsiburada hasInvoice; bağlantı vermez). Fatura merkezi buna göre kayıt açar. */
  kanalFaturaYuklu: z.string().optional(),
  /** Kanalın bildirdiği indirim adları (Trendyol discountDisplays); kimin karşıladığı kalemlerdeki satıcı/kanal indiriminde */
  indirimler: z.array(z.object({ ad: z.string().max(120), tutar: z.number().int() })).max(20).optional(),
  /** Veritabanı sürümü (çakışma denetimi); kayıtta saklanmaz, okurken eklenir */
  surum: z.number().int().min(0).default(0),
});
export type PazaryeriSiparisi = z.infer<typeof PazaryeriSiparisSema>;

/**
 * Siparişin ortamı. Alan eklenmeden (02.12.2026) önceki kayıtlarda: test bağlantısı siparişi HER ZAMAN stokDisi yazıyordu,
 * bu yüzden stoğa işlenmiş eski kayıt canlıdır; stokDisi olan eski kaydın kaynağı bilinmez (ciroya ve stoğa zaten girmez).
 */
export const kayitOrtami = (s: Pick<PazaryeriSiparisi, 'ortam' | 'stokDisi'>): 'canli' | 'test' | 'bilinmiyor' =>
  s.ortam ?? (s.stokDisi ? 'bilinmiyor' : 'canli');
/** Test (SIT) kaydı: ciro, kâr, vergi, stok, fatura, e-posta ve görevlerin hiçbirine katılmaz. */
export const testKaydiMi = (s: Pick<PazaryeriSiparisi, 'ortam' | 'stokDisi'>) => kayitOrtami(s) === 'test';

/* ---------------- Envanter / pazaryeri ayarları ---------------- */

const IlanOzellikSema = z.object({
  attributeId: z.number().int().positive(),
  ad: z.string().max(120).optional(),
  attributeValueIds: z.array(z.number().int().positive()).max(20).optional(),
  attributeValue: z.string().max(400).optional(),
  degerAdi: z.string().max(400).optional(),
});
const IlanSema = z.object({
  /** taslak: kaydedildi · gonderildi: kuyrukta · onay-bekliyor · reddedildi · hata: kuyruk reddetti · onaylandi */
  durum: z.enum(['taslak', 'gonderildi', 'onay-bekliyor', 'reddedildi', 'hata', 'onaylandi']).default('taslak'),
  barkod: z.string().trim().max(40).default(''),
  stokKodu: z.string().trim().max(100).default(''),
  anaKod: z.string().trim().max(40).default(''),
  baslik: z.string().trim().max(100).default(''),
  kategoriId: z.number().int().positive().optional(),
  kategoriAdi: z.string().max(300).optional(),
  markaId: z.number().int().positive().optional(),
  markaAdi: z.string().max(120).optional(),
  ozellikler: z.array(IlanOzellikSema).max(80).default([]),
  desi: z.number().min(0).max(10_000).optional(),
  kdv: z.number().int().min(0).max(20).default(20),
  /** Elle girilen kanal satış fiyatı (TL). Boşsa kanal fiyat kuralı uygulanır. */
  fiyat: z.number().positive().max(10_000_000).optional(),
  batchId: z.string().max(200).optional(),
  gonderim: z.string().optional(),
  kontrol: z.string().optional(),
  mesajlar: z.array(z.string().max(600)).max(20).default([]),
  /** Kanala en son gönderilen satış fiyatı ve zamanı */
  sonFiyat: z.number().optional(),
  sonFiyatTarih: z.string().optional(),
  fiyatBatchId: z.string().max(200).optional(),
});
/**
 * Hepsiburada'ya API ile yüklenen ürün (katalog "import") taslağı (01.12.2026). Trendyol taslağından ayrıdır:
 * HB özellik kimlikleri metin, değerleri de seçenek metnidir. Anahtar = barkod (kimlikParcasi).
 *  taslak · gonderildi: HB işliyor · incelemede: HB kontrol ediyor · eslesen: HB katalogdaki ürünle eşledi, onay bekliyor
 *  · onaylandi: satışa hazır · reddedildi · hata: yükleme reddedildi (eksik/yanlış alan)
 */
export const HB_ILAN_DURUMLARI = ['taslak', 'gonderildi', 'incelemede', 'eslesen', 'onaylandi', 'reddedildi', 'hata'] as const;
const HbIlanSema = z.object({
  durum: z.enum(HB_ILAN_DURUMLARI).default('taslak'),
  /** Taslağın nereden oluşturulduğu: site ürün kartı ya da Trendyol'daki onaylı ilan */
  kaynak: z.enum(['site', 'trendyol']).default('site'),
  urunId: z.string().max(120).optional(),
  baslik: z.string().trim().max(200).default(''),
  aciklama: z.string().max(30_000).default(''),
  barkod: z.string().trim().max(60).default(''),
  stokKodu: z.string().trim().max(100).default(''),
  varyantGrup: z.string().trim().max(100).default(''),
  marka: z.string().trim().max(120).default(''),
  garanti: z.number().int().min(0).max(240).default(24),
  kdv: z.number().int().min(0).max(20).default(20),
  desi: z.number().min(0).max(10_000).optional(),
  gorseller: z.array(z.string().max(1000)).max(10).default([]),
  fiyat: z.number().positive().max(10_000_000).optional(),
  stok: z.number().int().min(0).max(100_000).optional(),
  kategoriId: z.number().int().positive().optional(),
  kategoriAdi: z.string().max(300).optional(),
  /** HB kategori özelliği kimliği → değer (seçenek metni ya da serbest metin/bağlantı) */
  ozellikler: z.record(z.string().max(80), z.string().max(2000)).default({}),
  trackingId: z.string().max(120).optional(),
  gonderim: z.string().optional(),
  kontrol: z.string().optional(),
  hbDurum: z.string().max(120).optional(),
  hbSku: z.string().max(60).optional(),
  mesajlar: z.array(z.string().max(600)).max(20).default([]),
});
export type HbIlanTaslagi = z.infer<typeof HbIlanSema>;
const KanalAyarSema = z.object({
  /** Kanalın siparişlerinin stoğu etkilemeye başladığı an (ISO). Boşsa ilk aktarımda "şimdi" yazılır. */
  stokBaslangic: z.string().optional(),
  sonAktarim: z.string().optional(),
  sonAktarimOzet: z.string().optional(),
  sonApi: z.string().optional(),
  sonOtomatikApi: z.string().optional(),
  sonApiHata: z.string().optional(),
  sonStokHata: z.string().optional(),
  bekleyenStok: z.object({
    id: z.string(), tarih: z.string(),
    /** onceki: gönderim anında kanalda okunan adet (gecikmeli ilan listesini kanal tarafı değişiklik sanmamak için) */
    kalemler: z.array(z.object({ urunId: z.string(), kod: z.string(), stok: z.number().int().min(0), onceki: z.number().int().min(0).optional() })),
  }).optional(),
  /** Excel sütun eşleştirmesi: alan → başlığın normal() hali */
  sutunlar: z.record(z.string(), z.string()).default({}),
  /**
   * Pazaryerine bildirilen stok = gerçek stok − güvenlik payı. Varsayılan 0 (25.11.2026): mağazada çoğu ürün 1–3 adet;
   * pay 1 iken 1 adetlik ürün kanala hep 0 gidiyor, elle 1 yapılan ilan 5 dk içinde yeniden 0'a çekilip pasife düşüyordu.
   * Siparişler anlık bildirimle (webhook) geldiği için ortak stok saniyeler içinde düşer.
   */
  guvenlikPayi: z.number().int().min(0).max(1000).default(0),
  /** Ürün başına komisyon oranlarının kanaldan en son TAM (bütün sayfalar) çekildiği an */
  komisyonTarih: z.string().optional(),
  /** Son komisyon çekme denemesi (eksik sayfa geldiyse de yazılır; otomatik tekrar aralığı için — QA-01 P1-04) */
  komisyonDeneme: z.string().optional(),
  /** Otomatik taslak için bir kez denenmiş ilan barkodları: taslağı silinen ilan tekrar eklenmez */
  otoCekilen: z.array(z.string().max(120)).max(2000).default([]),
  /** Stok eşitlemesinde engel olmayan notlar (ör. bağlı barkod kanalda henüz onaylı değil) — kırmızı uyarı sayılmaz */
  sonStokNot: z.string().max(1000).optional(),
  /** Aynı site ürününe düşen birden çok kanal ilanı (çift ilan). Trendyol ilanları ekranı ve günlük kontrol yazar. */
  ciftIlanlar: z.array(z.object({ urunId: z.string(), barkodlar: z.array(z.string().max(120)).max(20) })).max(200).default([]),
  /** Stoğu 0 yapılarak satıştan kaldırıldığı onaylanan fazla (çift) ilan barkodları */
  kapatilanFazlaBarkodlar: z.array(z.string().max(120)).max(500).default([]),
  /** Ürün bazında: pazaryerinde satışta mı, en son oraya hangi stok yazıldı */
  urunler: z.record(z.string(), z.object({
    satista: z.boolean().default(true),
    /** "Kanaldan kaldır" istendi: kanal 0 adedi bildirince bağlantı kendiliğinden kalkar (kaldirilanlariAyir) */
    kaldir: z.boolean().optional(),
    kod: z.string().trim().min(1).max(120).optional(),
    bildirilen: z.number().int().min(0).optional(),
    sonHedef: z.number().int().min(0).optional(),
    tarih: z.string().optional(),
    /** Kanala en son gönderilen satış fiyatı (TL) ve zamanı — aynı fiyat 30 dk içinde yeniden gönderilmez */
    fiyat: z.number().nonnegative().optional(),
    fiyatTarih: z.string().optional(),
    /** Ürüne özel kanal satış fiyatı (TL). Boşsa kanal fiyat kuralı veya sitedeki son fiyat uygulanır. */
    ozelFiyat: z.number().positive().max(10_000_000).optional(),
    /**
     * Otomatik fiyat takibi (24.11.2026): yalnız açıkken zamanlayıcı bu ürünün kanal fiyatını hedef fiyata çeker.
     * Eşleştirme (bağlama) fiyata dokunmaz; kapalıyken fiyat yalnız panelde "Fiyatı gönder" düğmesiyle gider.
     */
    fiyatTakip: z.boolean().optional(),
    /** Kanalın bu ilan için uyguladığı komisyon oranı (baz puan, 1300 = %13) ve okunduğu an — kâr hesapları kullanır */
    komisyonBp: z.number().int().min(0).max(6000).optional(),
    komisyonTarih: z.string().optional(),
    /** Oran değiştiyse önceki oran ve değişimin okunduğu an (özel komisyon fırsatı / artışı panelde görünür) */
    komisyonOncekiBp: z.number().int().min(0).max(6000).optional(),
    komisyonDegisim: z.string().optional(),
    /** İş Merkezi komisyon değişim bildiriminin incelendiği / onaylandığı değişim zamanı */
    komisyonGoruldu: z.string().optional(),
    /** Kanalda müşterinin gördüğü fiyat (Trendyol priceSeenByCustomer; kampanya/kupon dahil) ve okunduğu an */
    gorunenFiyat: z.number().nonnegative().optional(),
    gorunenFiyatTarih: z.string().optional(),
    /** Kanalda en son okunan satış fiyatı (TL) ve zamanı — panelde "kanaldaki fiyat" olarak gösterilir */
    kanalFiyat: z.number().nonnegative().optional(),
    kanalFiyatTarih: z.string().optional(),
    /** Son fiyat gönderiminin kanal takip kimliği ve kanal reddettiyse sebebi (denetim AUD-014) */
    fiyatIstek: z.string().max(120).optional(),
    fiyatHata: z.string().max(300).optional(),
    /** Kanalın gönderilen fiyatı kabul ettiği an (toplu istek sonucu "başarılı"). İlan listesi birkaç dakika eski fiyatı döndürebilir. */
    fiyatOnay: z.string().optional(),
    /** Fiyat gönderilirken kanalda okunan (eski) fiyat: onaydan sonra gecikmeli gelen bu değer kanal tarafı değişiklik sayılmaz */
    fiyatOnceki: z.number().nonnegative().optional(),
    /**
     * Kanal satış limiti (STAB-01 §3, 07.12.2026): bu ilana en fazla bu kadar adet bildirilir; depo stoğu (urunler.stok) gerçek
     * fiziksel adet olarak kalır. Örnek: depoda 20, tavan 3 → kanala 3; bir satıştan sonra depo 19, kanal yine 3'e tamamlanır.
     * Tavanlı üründe kanal panelinde değişen adet depoya ALINMAZ (kanal adedi fiziksel stok değildir); sitedeki hedef geri yazılır.
     */
    stokTavani: z.number().int().min(1).max(20_000).optional(),
    /**
     * Son buybox okuması (STAB-01 §6, yalnız okuma — fiyat kendiliğinden değişmez). sira: 1 = "sepete ekle" bizde.
     * fiyatlar: kanalın bildirdiği ilk satıcı fiyatları (TL, 1. sıra önce; Trendyol yalnız lideri verir). Kampanyalı müşteri
     * fiyatı (gorunenFiyat) ile karıştırılmaz.
     */
    buybox: z.object({
      sira: z.number().int().min(1).max(10_000).optional(),
      saticiSayisi: z.number().int().min(0).max(10_000).optional(),
      cokSatici: z.boolean().optional(),
      fiyatlar: z.array(z.number().nonnegative()).max(3).default([]),
      bizimFiyat: z.number().nonnegative().optional(),
      tarih: z.string(),
    }).optional(),
    /** Son stok gönderiminin kanalca onaylandığı an ve gönderim öncesi kanaldaki adet (gecikmeli okuma ayrımı) */
    stokGonderimTarih: z.string().optional(),
    stokOnceki: z.number().int().min(0).optional(),
    /**
     * Kanal panelinden (ör. Trendyol satıcı paneli) elle değiştirilmiş görünen stok (29.11.2026): ilk okumada aday olur,
     * birkaç dakika sonra (aradaki siparişler aktarıldıktan sonra) aynı adet yine okunursa sitedeki ortak stoğa alınır.
     */
    disStok: z.object({
      stok: z.number().int().min(0), tarih: z.string(),
      /** Politika "onayli" iken yöneticinin kararı: al = siteye alınsın · yoksay = sitedeki stok kanala yazılsın */
      karar: z.enum(['al', 'yoksay']).optional(),
    }).optional(),
    /**
     * Aynı fiziksel ürünün bu kanaldaki diğer ilanları (QA02 EK-01). Stok ortaktır: satış hangi ilandan gelirse gelsin bir kez
     * düşer, kalan adet bütün ilanlara yazılır. Fiyat ilanın kendisinde kalır; panel ek ilanın fiyatına dokunmaz.
     */
    ekIlanlar: z.array(z.object({
      kod: z.string().trim().min(1).max(120),
      satista: z.boolean().default(true),
      bildirilen: z.number().int().min(0).optional(),
      sonHedef: z.number().int().min(0).optional(),
      tarih: z.string().optional(),
    })).max(10).optional(),
  })).default({}),
  /** Sitedeki sanal setlerin bu kanaldaki ilanları (set kimliği → ilan); bkz. lib/setIlan.ts */
  setIlanlari: z.record(z.string(), z.object({
    kod: z.string().trim().min(1).max(120), satista: z.boolean().default(true),
    bildirilen: z.number().int().min(0).optional(), sonHedef: z.number().int().min(0).optional(), tarih: z.string().optional(),
    kanalFiyat: z.number().nonnegative().optional(),
  })).default({}),
  /**
   * Kanal panelinde görülen stok farkı ne yapılsın (QA02 EK-02):
   *  otomatik: 4 dk sonra aynı adet yine okunursa siteye alınır (29.11.2026'daki mağaza sahibi isteği, varsayılan)
   *  onayli: siteye alınmadan önce panelde onay bekler (kampanya/rezervasyon kaynaklı geçici düşüş fiziksel stoğu değiştirmez)
   *  kapali: kanal farkı siteye hiç alınmaz; sitedeki stok kanala yazılır
   */
  disStokPolitikasi: z.enum(['otomatik', 'onayli', 'kapali']).default('otomatik'),
  /** Kanal genel fiyat kuralı: 0 bırakılırsa sitedeki son fiyat birebir kullanılır. */
  fiyatKurali: bosIseVarsayilan(z.object({
    yuzde: z.number().min(-50).max(300).default(0),
    ekTL: z.number().min(0).max(100_000).default(0),
    yuvarla: z.boolean().default(false),
  })),
  /** API ile kanala gönderilen ilanlar (ürün kimliği → taslak ve onay durumu) */
  ilanlar: z.record(z.string(), IlanSema).default({}),
  /** Yalnız Hepsiburada: API ile yüklenen ürün taslakları (barkod anahtarı → taslak ve onay durumu) */
  hbIlanlar: z.record(z.string(), HbIlanSema).default({}),
  /** Cevap bekleyen müşteri sorusu sayısı (otomatik işler 30 dakikada bir tazeler; İş Merkezi'nde görünür) */
  soru: bosIseVarsayilan(z.object({ bekleyen: z.number().int().min(0).default(0), tarih: z.string().optional() })),
  /**
   * Trendyol iade talepleri (claims) otomatik takibi (25.11.2026): `bekleyen` = depoya ulaşmış, onayınızı bekleyen kalem;
   * `acik` = müşterinin başlattığı, henüz depoya ulaşmamış; `islenen` = siparişin geçmişine yazılmış "kalem:durum" anahtarları.
   */
  iade: bosIseVarsayilan(z.object({
    bekleyen: z.number().int().min(0).default(0),
    acik: z.number().int().min(0).default(0),
    tarih: z.string().optional(),
    islenen: z.array(z.string().max(160)).max(400).default([]),
    /** Açık iade talepleri (03.12.2026): İş Merkezi'nin "Önce bunlar" bölümünde sipariş no, ürün ve sebep ile gösterilir */
    liste: z.array(z.object({
      siparisNo: z.string().max(40), urun: z.string().max(80), sebep: z.string().max(80).optional(),
      /** true: ürün depoya ulaştı, işleminiz bekleniyor · false: müşteri başlattı, ürün yolda */
      bekliyor: z.boolean(),
    })).max(20).default([]),
  })),
  /** Anlık sipariş bildirimi (webhook): kanalda kayıtlı abonelik ve son gelen bildirim */
  bildirim: bosIseVarsayilan(z.object({
    id: z.string().max(120).optional(),
    kurulum: z.string().optional(),
    son: z.string().optional(),
    sayi: z.number().int().min(0).default(0),
    /** Son bildirimlerin işlem takibi (kişisel veri yok): hangi paket, ne zaman geldi, işlendi mi (QA02-010) */
    islenen: z.string().optional(),
    olaylar: z.array(z.object({
      anahtar: z.string().max(80), no: z.string().max(40).optional(), durum: z.string().max(40).optional(),
      tarih: z.string(), sayi: z.number().int().min(1).default(1),
      is: z.enum(['bekliyor', 'basarili', 'tekrar', 'hata']).default('bekliyor'),
      deneme: z.number().int().min(0).default(0), hata: z.string().max(200).optional(),
    })).max(40).default([]),
  })),
});
export type KanalAyari = z.infer<typeof KanalAyarSema>;
export type KanalIlanTaslagi = z.infer<typeof IlanSema>;

/**
 * Pazaryeri hedef satış fiyatı:
 * 1) Ürüne özel kanal fiyatı (`urunler[id].ozelFiyat` veya `ilanlar[id].fiyat`) girilmişse o fiyat kullanılır.
 * 2) Kanal fiyat kuralı (`% fark`, `+TL ek`, `,90 yuvarlama`) girilmişse sitedeki son fiyata uygulanır.
 * 3) Hiçbiri yoksa sitedeki son fiyat (raf fiyatı; web sepette indirimi pazaryerine yansımaz) birebir kullanılır.
 */
export function kanalHedefFiyati(
  u: Pick<Urun, 'id' | 'fiyat' | 'sepetteIndirim' | 'firsat'>,
  kanalAyari?: Pick<KanalAyari, 'fiyatKurali' | 'urunler' | 'ilanlar'>,
  _simdi = Date.now(),
): { hedef: number; site: number; kaynak: 'ozel' | 'kural' | 'site' } {
  // Web sepet indirimi (sepetteIndirim) ve saatlik web fırsatı yalnız kendi web sitemize aittir; pazaryeri baz fiyatına sızmaz.
  const site = Math.round(u.fiyat * 100) / 100;
  const ozel = kanalAyari?.urunler?.[u.id]?.ozelFiyat ?? kanalAyari?.ilanlar?.[u.id]?.fiyat;
  if (ozel !== undefined && ozel > 0) {
    return { hedef: Math.round(ozel * 100) / 100, site, kaynak: 'ozel' };
  }
  const kural = kanalAyari?.fiyatKurali;
  if (kural && (kural.yuzde !== 0 || kural.ekTL !== 0 || kural.yuvarla)) {
    let hesap = site * (1 + kural.yuzde / 100) + kural.ekTL;
    if (kural.yuvarla) {
      hesap = Math.max(0.9, Math.floor(hesap) + 0.9);
    }
    return { hedef: Math.max(1, Math.round(hesap * 100) / 100), site, kaynak: 'kural' };
  }
  return { hedef: site, site, kaynak: 'site' };
}

export const EnvanterAyarSema = z.object({
  /** Tüm ürünler için kritik stok eşiği (ürüne özel eşik yoksa) */
  kritikVarsayilan: z.number().int().min(0).max(100000).default(3),
  urunKritik: z.record(z.string(), z.number().int().min(0).max(100000)).default({}),
  /** Mağaza sahibinin bilerek 0 stokta tuttuğu ürünler: rutin stok bitti uyarısı üretmez, ancak gerçek stok/sipariş hatalarını gizlemez */
  bilerekStoktaYok: z.record(z.string(), z.boolean()).default({}).transform((r): Record<string, boolean> => ({ 'fissler-vitaquick-premium-6l': true, ...r })),
  /** Pazaryeri ürün kodu (kodNormal) → mağaza ürün kimliği */
  eslesmeler: z.record(z.string(), z.string()).default({}),
  /**
   * Eşleştirme işlem geçmişi (15.12.2026 bölüm 7.2): elle bağlama, kod değişikliği, satış durumu, kaldırma, "bu kanalda satılmıyor"
   * ve otomatik bağlama. Yanlış eşleştirme kaldırılınca eski kod burada kalır; aynı koda yeniden bağlanabilir. En yeni 500 kayıt tutulur.
   * Eski sürüm bu alanı tanımaz ve yazarken düşürebilir; stok ve eşleşme verisini etkilemez.
   */
  eslesmeGecmisi: z.array(z.object({
    tarih: z.string(),
    kanal: z.enum(['trendyol', 'hepsiburada']),
    urunId: z.string().max(120),
    islem: z.enum(['baglandi', 'kod-degisti', 'satis-durumu', 'kaldiriliyor', 'satilmiyor', 'geri-alindi', 'otomatik']),
    eskiKod: z.string().max(120).optional(),
    yeniKod: z.string().max(120).optional(),
    not: z.string().max(200).optional(),
  })).max(500).default([]),
  /** Çok cihazlı İş Merkezi görev erteleme kayıtları (PE-02 · KVKK temiz; süresi dolanlar otomatik düşer) */
  isErtelemeleri: z.array(z.object({
    id: z.string().max(80),
    gorevAnahtari: z.string().max(200),
    ad: z.string().max(200),
    erteleyen: z.string().max(40),
    neden: z.string().max(160),
    ertelemeTarihi: z.string(),
    geriDonusZamani: z.string(),
    durum: z.enum(['aktif', 'suresi-doldu', 'iptal']).default('aktif'),
  })).max(200).default([]),
  epostaBildirimi: z.boolean().default(true),
  /** Zamanlayıcının (5 dk) kendiliğinden yaptığı işler. Panel › Bugünkü işler'den açılıp kapanır. */
  otomasyon: bosIseVarsayilan(z.object({
    /** Yeni Trendyol/Hepsiburada siparişinde mağazaya e-posta */
    yeniSiparisBildir: z.boolean().default(true),
    /** Yeni Trendyol paketini hemen "toplanıyor" (Picking) yap: müşteri iptali kapanır, kargo süreci başlar */
    otoToplama: z.boolean().default(false),
    /** Doğrulanmış faturaları otomatik ilet ve iletilemeyenleri tekrar dene — STAB-01 §5 gereği varsayılan KAPALI */
    otomatikFaturaIlet: z.boolean().default(false),
    /**
     * Kanal bazında otomatik iletim (07.12.2026, hepsi varsayılan KAPALI): eklentinin "İndir ve arşivle" ile gelen, bugünkü, panelden
     * oluşturulmuş ve doğrulanmış faturalar yalnız açık kanala gider. Sunucu ayarı FATURA_OTO_<KANAL>=0 acil durdurmadır.
     */
    faturaIletKanallari: z.object({
      trendyol: z.boolean().default(false), hepsiburada: z.boolean().default(false), web: z.boolean().default(false),
    }).default({ trendyol: false, hepsiburada: false, web: false }),
    /** Eski şema uyumluluğu (canlı JSONB okumalarında hata vermemesi için korunur; otomatik iletim yalnız otomatikFaturaIlet=true iken çalışır) */
    faturaYenidenDene: z.boolean().default(false),
    /** Günde bir: Trendyol hakedişini çek, ilan onaylarını yenile */
    gunlukIsler: z.boolean().default(true),
    /** Günde bir: barkodu/stok kodu sitedeki ürünle aynı olan Trendyol ilanlarını bağla (stok ortak, fiyata dokunmaz) */
    otoBagla: z.boolean().default(true),
    /** Ana anahtar: "otomatik fiyat takibi" açık ürünlerin kanal fiyatını hedef fiyatla kendiliğinden aynı tut */
    otoFiyat: z.boolean().default(true),
    /** Saatte bir: Trendyol'da açılan, sitede karşılığı olmayan yeni ilanı siteye TASLAK ürün olarak ekle (yayına kendiliğinden girmez) */
    otoTaslak: z.boolean().default(true),
    sonTaslakKontrol: z.string().optional(),
    sonGunluk: z.string().optional(),
    sonCalisma: z.string().optional(),
    /** Son çalışmanın kısa özeti (panelde gösterilir) */
    sonOzet: z.array(z.string().max(300)).max(20).default([]),
  })),
  kanallar: bosIseVarsayilan(z.object({ trendyol: bosIseVarsayilan(KanalAyarSema), hepsiburada: bosIseVarsayilan(KanalAyarSema) })),
});
export type EnvanterAyarlari = z.infer<typeof EnvanterAyarSema>;
export const bosAyarlar = (): EnvanterAyarlari => EnvanterAyarSema.parse({});

export const kritikEsik = (a: EnvanterAyarlari, urunId: string) => a.urunKritik[urunId] ?? a.kritikVarsayilan;

/**
 * Pazaryerinde stok 0 olması gerekirken hâlâ >0 bildirilen (aşırı satış riski taşıyan) kanalları döner.
 * Bu gerçek bir senkronizasyon sorunudur; `bilerekStoktaYok` olsa bile ASLA gizlenmez.
 */
export function pazaryerindeYanlisStokKanallari(
  u: Pick<Urun, 'id' | 'stok'>,
  envanter: EnvanterAyarlari,
): Kanal[] {
  if (u.stok > 0) return [];
  return KANAL_LISTESI.filter((k) => {
    const kayit = envanter.kanallar[k].urunler[u.id];
    return Boolean(kayit?.kod && kayit.satista !== false && (kayit.bildirilen ?? 0) > 0);
  });
}

/**
 * Rutin stok uyarısı kontrolü:
 * - Negatif stok (`u.stok < 0`) veya pazaryerinde yanlış stok (`bildirilen > 0` iken `u.stok <= 0`) her zaman uyarır.
 * - Mağaza sahibinin `bilerekStoktaYok` işaretlediği 0 stoklu ürün rutin "tükendi" görevi üretmez.
 * - Diğer yayındaki ürünlerde `u.stok <= kritikEsik` ise uyarır.
 */
export function rutinStokUyarisiVarMi(
  u: Pick<Urun, 'id' | 'durum' | 'stok'>,
  envanter: EnvanterAyarlari,
): boolean {
  if (u.stok < 0) return true;
  if (pazaryerindeYanlisStokKanallari(u, envanter).length > 0) return true;
  if (u.durum !== 'yayinda') return false;
  if (u.stok === 0 && envanter.bilerekStoktaYok[u.id]) return false;
  return u.stok <= kritikEsik(envanter, u.id);
}

/* ---------------- Excel / CSV sütunları ---------------- */

export const ALANLAR = {
  siparisNo: { ad: 'Sipariş no', es: ['siparisno', 'siparisnumarasi', 'siparisnum', 'ordernumber', 'orderno', 'siparis', 'siparisid'] },
  paketNo: { ad: 'Paket no', es: ['paketno', 'paketnumarasi', 'paketid', 'shipmentpackageid', 'packagenumber', 'kargopaketno', 'paket', 'paketkodu'] },
  tarih: { ad: 'Sipariş tarihi', es: ['siparistarihi', 'tarih', 'orderdate', 'siparisolusturmatarihi', 'olusturmatarihi', 'siparisverilmetarihi', 'siparistarihisaati'] },
  durum: { ad: 'Durum', es: ['siparisstatusu', 'siparisdurumu', 'durum', 'statu', 'status', 'paketstatusu', 'paketdurumu', 'kalemstatusu', 'kalemdurumu', 'shipmentpackagestatus', 'siparisstatu'] },
  barkod: { ad: 'Barkod', es: ['barkod', 'barcode', 'urunbarkodu', 'barkodno', 'barkodnumarasi'] },
  stokKodu: { ad: 'Stok kodu', es: ['stokkodu', 'saticistokkodu', 'merchantsku', 'sku', 'urunkodu', 'saticiurunkodu', 'stockcode', 'modelkodu'] },
  urunAdi: { ad: 'Ürün adı', es: ['urunadi', 'urun', 'productname', 'urunismi', 'urunbasligi', 'urunaciklamasi', 'name'] },
  adet: { ad: 'Adet', es: ['adet', 'miktar', 'quantity', 'urunadedi', 'satisadedi', 'adeti'] },
  birimFiyat: { ad: 'Birim fiyat', es: ['birimfiyat', 'birimfiyati', 'satisfiyati', 'fiyat', 'price', 'unitprice', 'birimsatisfiyati', 'lineunitprice'] },
  tutar: { ad: 'Tutar', es: ['faturalanacaktutar', 'faturalandirilacaktutar', 'faturalandirilacaksatisfiyati', 'satistutari', 'toplamtutar', 'tutar', 'toplam', 'odenentutar', 'amount', 'totalprice', 'packagetotalprice'] },
  musteri: { ad: 'Müşteri / alıcı', es: ['alici', 'aliciadi', 'musteri', 'musteriadi', 'musteriadsoyad', 'adsoyad', 'customername', 'aliciadsoyad', 'musteriismi', 'aliciismi'] },
  il: { ad: 'İl', es: ['il', 'sehir', 'city', 'teslimatili', 'aliciil', 'teslimatsehri'] },
  ilce: { ad: 'İlçe', es: ['ilce', 'district', 'town', 'teslimatilcesi', 'aliciilce'] },
  kargoFirma: { ad: 'Kargo firması', es: ['kargofirmasi', 'kargo', 'cargoprovidername', 'tasiyicifirma', 'kargofirma', 'cargocompany'] },
  kargoTakip: { ad: 'Kargo takip no', es: ['kargokodu', 'kargotakipno', 'kargotakipnumarasi', 'takipno', 'takipnumarasi', 'cargotrackingnumber', 'gonderikodu', 'kargobarkodu', 'trackingnumber'] },
  sonKargo: { ad: 'Son kargolama tarihi', es: ['termin', 'terminsuresi', 'terminsuresininbittigitarih', 'kargoyasonteslimtarihi', 'sonkargoteslimtarihi', 'agreeddeliverydate', 'duedate', 'kargolamasontarihi'] },
} as const;
export type Alan = keyof typeof ALANLAR;
export const ALAN_LISTESI = Object.keys(ALANLAR) as Alan[];

export interface SutunSonucu {
  baslikSatiri: number;
  basliklar: string[];
  /** alan → sütun sırası */
  eslesme: Partial<Record<Alan, number>>;
  eksik: string[];
}

/** Bir satırdaki başlıkları alanlarla eşler. Kayıtlı eşleştirme önce, sonra tam eşleşme, sonra "ile başlayan". */
function satiriEsle(basliklar: string[], kayitli: Record<string, string>): Partial<Record<Alan, number>> {
  const kodlar = basliklar.map(normal);
  const eslesme: Partial<Record<Alan, number>> = {};
  const kullanilan = new Set<number>();
  const ata = (alan: Alan, i: number) => { if (i >= 0 && !kullanilan.has(i) && eslesme[alan] === undefined) { eslesme[alan] = i; kullanilan.add(i); } };
  for (const alan of ALAN_LISTESI) if (kayitli[alan]) ata(alan, kodlar.indexOf(kayitli[alan]!));
  for (const alan of ALAN_LISTESI) for (const e of ALANLAR[alan].es) ata(alan, kodlar.findIndex((k, i) => k === e && !kullanilan.has(i)));
  for (const alan of ALAN_LISTESI) for (const e of ALANLAR[alan].es) {
    if (e.length < 5) continue;
    ata(alan, kodlar.findIndex((k, i) => !kullanilan.has(i) && k.startsWith(e)));
  }
  return eslesme;
}

export function zorunluEksikler(e: Partial<Record<Alan, number>>): string[] {
  const eksik: string[] = [];
  if (e.siparisNo === undefined && e.paketNo === undefined) eksik.push('Sipariş no veya paket no');
  if (e.barkod === undefined && e.stokKodu === undefined && e.urunAdi === undefined) eksik.push('Barkod, stok kodu veya ürün adı');
  if (e.adet === undefined) eksik.push('Adet');
  if (e.tarih === undefined) eksik.push('Sipariş tarihi');
  return eksik;
}

/** Başlık satırını bulur (ilk 15 satırda en çok alan eşleşen satır: rapor başlığı/boş satırlar atlanır) */
export function sutunlariBul(tablo: string[][], kayitli: Record<string, string> = {}): SutunSonucu {
  let en: SutunSonucu = { baslikSatiri: 0, basliklar: tablo[0] ?? [], eslesme: {}, eksik: [] };
  let enSayi = -1;
  for (let i = 0; i < Math.min(15, tablo.length); i++) {
    const basliklar = (tablo[i] ?? []).map((x) => String(x ?? '').trim());
    const eslesme = satiriEsle(basliklar, kayitli);
    const sayi = Object.keys(eslesme).length;
    if (sayi > enSayi) { en = { baslikSatiri: i, basliklar, eslesme, eksik: [] }; enSayi = sayi; }
  }
  en.eksik = zorunluEksikler(en.eslesme);
  return en;
}

export interface TabloSonucu { siparisler: GelenSiparis[]; uyarilar: string[]; atlanan: number }

/** Excel/CSV satırlarını siparişlere çevirir. Aynı paket birden çok satırdaysa kalemler birleşir. */
export function tablodanSiparisler(kanal: Kanal, tablo: string[][], s: SutunSonucu): TabloSonucu {
  const e = s.eslesme;
  const al = (r: string[], a: Alan) => (e[a] === undefined ? '' : String(r[e[a]!] ?? '').trim());
  const gruplar = new Map<string, GelenSiparis>();
  const uyarilar: string[] = [];
  let atlanan = 0;
  let tutarsiz = 0;
  if (e.durum === undefined) uyarilar.push('Dosyada durum sütunu yok: siparişler "Hazırlanacak" sayıldı. İptaller stoğa ancak durumlu dosya yüklenince geri eklenir.');
  for (const [i, r] of tablo.slice(s.baslikSatiri + 1).entries()) {
    if (!r.some((x) => String(x ?? '').trim())) continue;
    const satir = s.baslikSatiri + i + 2;
    const siparisNo = al(r, 'siparisNo');
    const paketNo = al(r, 'paketNo');
    // Hepsiburada kaydı sipariş numarasıyla tutulur (API ile aynı anahtar); Trendyol'da paket numarası
    const anahtar = kanal === 'hepsiburada' ? siparisNo || paketNo : paketNo || siparisNo;
    if (!anahtar) { atlanan++; continue; } // toplam satırı, açıklama vb.
    const adet = Number(al(r, 'adet').replace(',', '.'));
    if (!Number.isInteger(adet) || adet < 1 || adet > 10000) { uyarilar.push(`${satir}. satır atlandı: adet okunamadı ("${al(r, 'adet')}").`); atlanan++; continue; }
    const tarih = tarihOku(al(r, 'tarih'));
    if (!tarih) { uyarilar.push(`${satir}. satır atlandı: tarih okunamadı ("${al(r, 'tarih')}").`); atlanan++; continue; }
    const barkod = al(r, 'barkod') || undefined;
    const stokKodu = al(r, 'stokKodu') || undefined;
    const ad = al(r, 'urunAdi') || stokKodu || barkod || 'Ürün';
    const birim = kurusOku(al(r, 'birimFiyat'));
    let tutar = kurusOku(al(r, 'tutar'));
    if (tutar === undefined) tutar = birim !== undefined ? birim * adet : 0;
    if (tutar === 0) tutarsiz++;
    let g = gruplar.get(anahtar);
    if (!g) {
      g = {
        kanal, anahtar, siparisNo: siparisNo || anahtar, paketNo: paketNo || undefined, tarih, hamDurum: al(r, 'durum'),
        musteri: al(r, 'musteri') || undefined, il: al(r, 'il') || undefined, ilce: al(r, 'ilce') || undefined,
        kargoFirma: al(r, 'kargoFirma') || undefined, kargoTakip: al(r, 'kargoTakip') || undefined,
        sonKargoTarihi: tarihOku(al(r, 'sonKargo')), kalemler: [],
      };
      gruplar.set(anahtar, g);
    }
    g.kalemler.push({ barkod, stokKodu, ad, adet, tutar, hamDurum: al(r, 'durum') || undefined });
  }
  if (tutarsiz) uyarilar.push(`${tutarsiz} kalemde tutar okunamadı (0 TL sayıldı). Tutar/fiyat sütununu kontrol edin.`);
  return { siparisler: [...gruplar.values()], uyarilar, atlanan };
}

/* ---------------- Resmî API yanıtları ---------------- */

type Ham = Record<string, unknown>;
const nesne = (v: unknown): Ham => (v && typeof v === 'object' ? v as Ham : {});
const yazi = (...v: unknown[]) => { for (const x of v) if (x !== undefined && x !== null && String(x).trim() !== '') return String(x).trim(); return undefined; };
const sayi = (...v: unknown[]) => { for (const x of v) { const n = typeof x === 'number' ? x : typeof x === 'string' && x.trim() ? Number(x) : NaN; if (Number.isFinite(n)) return n; } return undefined; };
/** { amount: 12.5, currency: 'TRY' } ya da düz sayı → kuruş */
const paraKurus = (...v: unknown[]) => { for (const x of v) { const n = sayi(nesne(x).amount, x); if (n !== undefined) return Math.round(n * 100); } return undefined; };

/**
 * Trendyol getShipmentPackages (v2) paketi → ortak biçim.
 * Not: Trendyol orderDate değerini Türkiye saatini UTC gibi kodlayarak verir (belgede "GMT+3"); 3 saat düşülür.
 */
/** Trendyol paket numarası; "0" (paket henüz oluşmamış) numara sayılmaz. */
const tyPaketNo = (v: unknown) => { const s = yazi(v); return s && !/^0+$/.test(s) ? s : undefined; };

/**
 * Trendyol siparişi akışta paketi oluşmadan görünebilir: shipmentPackageId = 0, durum "Approved" (03.12.2026 canlıda,
 * sipariş 11903286623). Böyle bir satır sipariş sayılırsa "trendyol-0" kimlikli hayalet kayıt açılıyor, stok bir kez o
 * kayıtla, 44 sn sonra gerçek paket gelince bir kez daha düşüyor ve kayıt faturasız "yeni" sipariş olarak kalıyordu.
 * Bu satırlar atlanır; gerçek paket kendi numarasıyla sonraki çekimde/bildirimde gelir.
 */
export function trendyolPaketiHenuzYok(p: Ham): boolean {
  const sp = p.shipmentPackageId;
  return sp !== undefined && sp !== null ? !tyPaketNo(sp) : !tyPaketNo(p.id);
}

export function trendyolPaketi(p: Ham): GelenSiparis | undefined {
  if (trendyolPaketiHenuzYok(p)) return undefined;
  const paketNo = tyPaketNo(p.shipmentPackageId) ?? tyPaketNo(p.id);
  const siparisNo = yazi(p.orderNumber);
  const tarihMs = sayi(p.orderDate);
  const tarih = tarihMs === undefined ? undefined : tarihOku(tarihMs - 3 * 3600e3);
  if (!paketNo || !siparisNo || !tarih) return undefined;
  const adres = nesne(p.shipmentAddress);
  const satirlar = Array.isArray(p.lines) ? p.lines.map(nesne) : [];
  const kalemler: GelenKalem[] = [];
  for (const l of satirlar) {
    const adet = sayi(l.quantity);
    if (adet === undefined || !Number.isSafeInteger(adet) || adet < 1) return undefined;
    const netBirim = paraKurus(l.lineUnitPrice)
      ?? ((paraKurus(l.lineGrossAmount, l.price) ?? 0) - (paraKurus(l.lineSellerDiscount, l.discount) ?? 0));
    // İndirimin kimin bütçesinden olduğu (belge: "Sipariş Paketlerini Çekme Servisindeki İndirim Gösterimleri"):
    // lineTyDiscount = Trendyol karşılar (satıcıya yansımaz), lineSellerDiscount = satıcı karşılar. Satır alanları birim başınadır;
    // discountDetails her adet için ayrı satırdır (varsa toplamı kesin tutardır).
    const detaylar = Array.isArray(l.discountDetails) ? l.discountDetails.map(nesne) : [];
    const topla = (alan: string) => detaylar.reduce((t, d) => t + (paraKurus(d[alan]) ?? 0), 0);
    const kanalIndirimi = detaylar.length ? topla('lineItemTyDiscount') : (paraKurus(l.lineTyDiscount) ?? 0) * adet;
    const saticiIndirimi = detaylar.length ? topla('lineItemSellerDiscount') : (paraKurus(l.lineSellerDiscount) ?? 0) * adet;
    const hamKdv = sayi(l.vatRate, l.vatBaseAmount);
    const kdvOrani = hamKdv !== undefined && [0, 1, 10, 20].includes(Math.round(hamKdv)) ? Math.round(hamKdv) : undefined;
    const hamKomOran = sayi(l.commission);
    const komisyonBp = hamKomOran !== undefined && hamKomOran >= 0 && hamKomOran <= 60 ? Math.round(hamKomOran * 100) : undefined;
    kalemler.push({
      barkod: yazi(l.barcode), stokKodu: yazi(l.stockCode, l.merchantSku), ad: yazi(l.productName) ?? 'Ürün',
      satirId: yazi(l.lineId, l.id), adet, tutar: Math.max(0, netBirim * adet), hamDurum: yazi(l.orderLineItemStatusName),
      ...(kanalIndirimi > 0 ? { kanalIndirimi } : {}),
      ...(saticiIndirimi > 0 ? { saticiIndirimi } : {}),
      ...(komisyonBp !== undefined ? { komisyonBp } : {}),
      ...(kdvOrani !== undefined ? { kdvOrani } : {}),
    });
  }
  if (!kalemler.length) return undefined;
  // Paketin kargo desisi (Trendyol pakette "cargoDeci" verirse): tek ürünlü pakette birim desiye çevrilip kâra yazılır.
  // Alan gelmezse hiçbir şey değişmez (panelde girilen desi kullanılır).
  const paketDesi = sayi(p.cargoDeci);
  if (paketDesi !== undefined && paketDesi > 0 && paketDesi <= 4500 && kalemler.length === 1) {
    kalemler[0]!.desi = Math.round((paketDesi / kalemler[0]!.adet) * 100) / 100;
  }
  const sonKargo = sayi(p.agreedDeliveryDate);
  const asilPaketler = Array.isArray(p.originPackageIds)
    ? p.originPackageIds.map((x) => yazi(x)).filter((x): x is string => !!x) : undefined;
  return {
    kanal: 'trendyol', anahtar: paketNo, siparisNo, paketNo,
    tarih,
    guncelleme: tarihOku(p.lastModifiedDate),
    asilPaketler,
    hamDurum: yazi(p.shipmentPackageStatus, p.status) ?? '',
    musteri: yazi(adres.fullName, [p.customerFirstName, p.customerLastName].filter(Boolean).join(' ')),
    il: yazi(adres.city), ilce: yazi(adres.district),
    kargoFirma: yazi(p.cargoProviderName), kargoTakip: yazi(p.cargoTrackingNumber),
    sonKargoTarihi: tarihOku(sonKargo),
    toplam: paraKurus(p.packageTotalPrice, p.totalPrice),
    kalemler,
    faturaLink: guvenliHttps(p.invoiceLink),
    ...(() => {
      const liste = (Array.isArray(p.discountDisplays) ? p.discountDisplays.map(nesne) : [])
        .flatMap((d) => { const ad = yazi(d.displayName); const tutar = paraKurus(d.discountAmount); return ad && tutar ? [{ ad: ad.slice(0, 120), tutar }] : []; });
      return liste.length ? { indirimler: liste.slice(0, 20) } : {};
    })(),
    fatura: faturaAlicisi(nesne(p.invoiceAddress), {
      tckn: p.tcIdentityNumber ?? nesne(p.invoiceAddress).identityNumber, eposta: p.customerEmail,
      ad: [p.customerFirstName, p.customerLastName].filter(Boolean).join(' '),
    }),
  };
}

/** Yalnız https bağlantı (en fazla 1000 karakter); değilse undefined */
function guvenliHttps(v: unknown): string | undefined {
  const s = yazi(v);
  if (!s || s.length > 1000) return undefined;
  try { return new URL(s).protocol === 'https:' ? s : undefined; } catch { return undefined; }
}

/** Kanal adresi → fatura alıcısı. Boş alanlar atlanır; hiçbir bilgi yoksa undefined. */
function faturaAlicisi(a: Ham, ek: { tckn?: unknown; eposta?: unknown; ad?: unknown } = {}): FaturaAlicisi | undefined {
  const k = (v: unknown, n: number) => yazi(v)?.slice(0, n);
  const rakam = (v: unknown, n: number) => { const x = yazi(v)?.replace(/\D/g, ''); return x && x.length <= n ? x : undefined; };
  const f: FaturaAlicisi = {
    ad: k(a.fullName ?? a.name ?? [a.firstName, a.lastName].filter(Boolean).join(' '), 200) ?? k(ek.ad, 200),
    firma: k(a.company ?? a.companyName, 200),
    vergiDairesi: k(a.taxOffice, 120),
    vergiNo: rakam(a.taxNumber, 20),
    tckn: rakam(ek.tckn ?? a.turkishIdentityNumber ?? a.identityNumber, 11),
    adres: k(a.fullAddress ?? [a.address1, a.address2, a.address, a.neighborhood].filter(Boolean).join(' '), 600),
    il: k(a.city, 80), ilce: k(a.district ?? a.town, 80),
    eposta: k(ek.eposta ?? a.email, 200),
  };
  for (const key of Object.keys(f) as (keyof FaturaAlicisi)[]) if (!f[key]) delete f[key];
  return Object.keys(f).length ? f : undefined;
}

/**
 * Hepsiburada fatura alıcısı. Yapı (SIT ortamında doğrulandı, 24.11.2026):
 * invoice = { turkishIdentityNumber, taxNumber, taxOffice, address: { address, name, email, city, town (ilçe), district (mahalle) } }.
 * invoice nesnesi doğrudan yayılırsa "address" alanı nesne olarak kalır ve adres "[object Object]" yazılırdı.
 */
function hbFaturaAlicisi(l: Ham): FaturaAlicisi | undefined {
  const f = nesne(l.invoice);
  const adr = { ...nesne(l.invoiceAddress), ...nesne(f.address) };
  return faturaAlicisi(
    { ...adr, address: yazi(adr.address), district: yazi(adr.town, adr.district), taxOffice: f.taxOffice, taxNumber: f.taxNumber },
    { tckn: f.turkishIdentityNumber, eposta: yazi(adr.email, nesne(l.customer).email), ad: yazi(adr.name, l.customerName) },
  );
}

/** hasInvoice paket bazlıdır. İlk paketin faturası diğer paketleri tamamlamaz. */
export function hbPaketlerFaturaliMi(kalemler: Ham[]): boolean {
  const paketler = new Map<string, boolean>();
  for (const k of kalemler) {
    if (/^cancel/i.test(yazi(k.status) ?? '')) continue;
    // Eski yanıtlarda paket numarası yoksa aynı sipariş içindeki satırlar tek grup olarak kalır.
    const paket = yazi(k.packageNumber) ?? '';
    paketler.set(paket, paketler.get(paket) === true || k.hasInvoice === true || k.hasInvoice === 'true');
  }
  return paketler.size > 0 && [...paketler.values()].every(Boolean);
}

/**
 * Hepsiburada OMS sipariş listesi kalem kalem gelir (her satır bir ürün satırı). Sipariş numarasına göre gruplanır.
 * Alan adları kaynaklar arasında farklı yazılabildiği için birden çok aday okunur.
 * Dikkat: Hepsiburada'da "barcode" ürün barkodu değil KARGO barkodudur; ürün kimliği merchantSKU'dur.
 */
export function hepsiburadaSatirlari(satirlar: Ham[]): GelenSiparis[] {
  const gruplar = new Map<string, GelenSiparis>();
  const faturaSatirlari = new Map<string, Ham[]>();
  for (const l of satirlar) {
    const siparisNo = yazi(l.orderNumber, nesne(l.order).orderNumber);
    const tarih = tarihOku(yazi(l.orderDate, l.createdDate));
    const adet = sayi(l.quantity, l.qty);
    if (!siparisNo || !tarih || adet === undefined || !Number.isSafeInteger(adet) || adet < 1) {
      throw new Error('Hepsiburada sipariş kaleminde tarih, sipariş numarası veya adet geçersiz.');
    }
    const tutar = paraKurus(l.totalPrice) ?? (paraKurus(l.unitPrice, l.price) ?? 0) * adet;
    const adres = nesne(l.shippingAddress ?? l.deliveryAddress);
    const kargo = l.cargoCompany && typeof l.cargoCompany === 'object' ? nesne(l.cargoCompany).name : l.cargoCompany;
    let g = gruplar.get(siparisNo);
    if (!g) {
      g = {
        kanal: 'hepsiburada', anahtar: siparisNo, siparisNo, paketNo: yazi(l.packageNumber), tarih,
        hamDurum: yazi(l.status, l.packageStatus) ?? '',
        musteri: yazi(l.customerName, l.recipientName, adres.name, adres.fullName),
        il: yazi(adres.city), ilce: yazi(adres.town, adres.district),
        kargoFirma: yazi(kargo, nesne(l.cargoCompanyModel).name, nesne(l.cargoCompanyModel).shortName),
        kargoTakip: yazi(l.trackingInfoCode, l.trackingNumber, l.barcode),
        sonKargoTarihi: tarihOku(yazi(l.dueDate) ?? ''), kalemler: [],
        fatura: hbFaturaAlicisi(l),
      };
      gruplar.set(siparisNo, g);
      faturaSatirlari.set(siparisNo, []);
    }
    const guncelleme = tarihOku(yazi(l.lastStatusUpdateDate, l.lastModifiedDate));
    if (guncelleme && (!g.guncelleme || guncelleme > g.guncelleme)) g.guncelleme = guncelleme;
    const sonKargo = tarihOku(yazi(l.dueDate));
    if (sonKargo && (!g.sonKargoTarihi || sonKargo < g.sonKargoTarihi)) g.sonKargoTarihi = sonKargo;
    const hbInd = nesne(l.hbDiscount);
    const saticiInd = nesne(l.merchantDiscount);
    const kanalIndirimi = paraKurus(hbInd.totalPrice, l.hbDiscount) ?? ((paraKurus(hbInd.unitPrice) ?? 0) * adet);
    const saticiIndirimi = paraKurus(saticiInd.totalPrice, l.merchantDiscount) ?? ((paraKurus(saticiInd.unitPrice) ?? 0) * adet);
    const hamKomOran = sayi(l.commissionRate, nesne(l.commission).rate);
    const komisyonBp = hamKomOran !== undefined && hamKomOran >= 0 && hamKomOran <= 60 ? Math.round(hamKomOran * 100) : undefined;
    const komisyonTutari = paraKurus(nesne(l.commission).amount, typeof l.commission === 'object' ? nesne(l.commission).value : undefined);
    const hamKdv = sayi(l.vatRate);
    const kdvOrani = hamKdv !== undefined && [0, 1, 10, 20].includes(Math.round(hamKdv)) ? Math.round(hamKdv) : undefined;
    // HB'nin bu ürün için kullandığı birim desi (kargo ücreti buna göre kesilir); panelde elle girilen desiden önce gelir
    const hbDesi = sayi(l.deci);
    faturaSatirlari.get(siparisNo)!.push(l);
    g.kalemler.push({
      stokKodu: yazi(l.merchantSKU, l.merchantSku), barkod: yazi(l.productBarcode, l.ean),
      satirId: yazi(l.lineItemId, l.id),
      ad: yazi(l.productName, l.name) ?? yazi(l.merchantSKU, l.merchantSku, l.sku) ?? 'Ürün',
      adet, tutar: Math.max(0, tutar), hamDurum: yazi(l.status),
      ...(kanalIndirimi > 0 ? { kanalIndirimi } : {}),
      ...(saticiIndirimi > 0 ? { saticiIndirimi } : {}),
      ...(komisyonBp !== undefined ? { komisyonBp } : {}),
      ...(komisyonTutari !== undefined && komisyonTutari > 0 ? { komisyonTutari } : {}),
      ...(kdvOrani !== undefined ? { kdvOrani } : {}),
      ...(hbDesi !== undefined && hbDesi > 0 && hbDesi <= 4500 ? { desi: hbDesi } : {}),
    });
  }
  for (const siparis of gruplar.values()) {
    if (hbPaketlerFaturaliMi(faturaSatirlari.get(siparis.siparisNo)!)) siparis.faturaYuklu = true;
    const ilk = siparis.kalemler[0]?.hamDurum ?? '';
    // Hepsiburada siparişinde bir paket iptal olurken başka bir paket kargoda olabilir.
    siparis.hamDurum = siparis.kalemler.every((k) => k.hamDurum === ilk) ? ilk : 'Karma';
  }
  return [...gruplar.values()];
}

/* ---------------- Ürün eşleştirme ---------------- */

/**
 * urunEsle için bir kez kurulan dizin: ürün kimliği, GTIN / stok kodu → ürünler ve kanal ilan kodu → ürün kimlikleri.
 * Aktarımda her kalem için bütün ürünleri (ve her birinin barkodunu yeniden) taramamak için (QA-04 hız testi:
 * 10.000 ürünle 5.000 siparişlik aktarım 189 sn sürüyordu). Eşleştirme kuralları aynıdır.
 */
export type UrunDizini = { id: Map<string, Urun>; kodla: (kd: string) => Urun[]; ilan: Map<Kanal, Map<string, string[]>> };
export function urunDizini(m: Pick<Magaza, 'urunler'>, a: EnvanterAyarlari): UrunDizini {
  const id = new Map<string, Urun>();
  for (const u of m.urunler) if (!id.has(u.id)) id.set(u.id, u);
  // GTIN / stok kodu dizini yalnız kanal eşleşmesi bulunamayınca (ilk ihtiyaçta) kurulur: eski davranıştaki gibi barkod yalnız gerekince okunur
  let kod: Map<string, Urun[]> | undefined;
  const kodla = (kd: string): Urun[] => {
    if (!kod) {
      const harita = new Map<string, Urun[]>();
      const kodEkle = (k: string | undefined, u: Urun) => {
        if (!k) return;
        const l = harita.get(k);
        if (!l) harita.set(k, [u]); else if (!l.includes(u)) l.push(u);
      };
      for (const u of m.urunler) {
        kodEkle(urunGtin(u), u);
        if (u.sku) kodEkle(kodNormal(u.sku), u);
      }
      kod = harita;
    }
    return kod.get(kd) ?? [];
  };
  const ilan = new Map<Kanal, Map<string, string[]>>();
  for (const kanal of Object.keys(a.kanallar) as Kanal[]) {
    const harita = new Map<string, string[]>();
    for (const [urunId, v] of Object.entries(a.kanallar[kanal].urunler)) {
      for (const k of new Set([v.kod, ...(v.ekIlanlar ?? []).map((e) => e.kod)])) {
        if (!k) continue;
        const l = harita.get(k);
        if (!l) harita.set(k, [urunId]); else l.push(urunId);
      }
    }
    ilan.set(kanal, harita);
  }
  return { id, kodla, ilan };
}

export function urunEsle(
  k: Pick<GelenKalem, 'barkod' | 'stokKodu'>, m: Pick<Magaza, 'urunler'>, a: EnvanterAyarlari, kanal?: Kanal, dizin: UrunDizini = urunDizini(m, a),
): Urun | undefined {
  // Set ilanının kodu tekil ürüne eşlenmez
  if (kanal && [k.barkod, k.stokKodu].some((x) => x && setKoduMu(a.kanallar[kanal], x))) return undefined;
  const listeKodu = kanal === 'trendyol' ? k.barkod : k.stokKodu;
  if (kanal && listeKodu) {
    const kayitlar = dizin.ilan.get(kanal)?.get(listeKodu) ?? [];
    if (kayitlar.length) return kayitlar.length === 1 ? dizin.id.get(kayitlar[0]!) : undefined;
  }
  const kodlar = [k.barkod, k.stokKodu].filter(Boolean).map(kodNormal).filter(Boolean);
  const eslesenler = new Set<Urun>();
  for (const kd of kodlar) {
    const id = Object.hasOwn(a.eslesmeler, kd) ? a.eslesmeler[kd] : undefined;
    const u = id ? dizin.id.get(id) : undefined;
    if (u) eslesenler.add(u);
    else for (const aday of dizin.kodla(kd)) eslesenler.add(aday);
  }
  return eslesenler.size === 1 ? [...eslesenler][0] : undefined;
}
export const kalemKodu = (k: Pick<GelenKalem, 'barkod' | 'stokKodu' | 'ad'>) => kodNormal(k.barkod) || kodNormal(k.stokKodu) || normal(k.ad);

/* ---------------- Birleştirme ve stok planı ---------------- */

export interface BirlesimOzeti {
  yeni: number;
  guncellenen: number;
  degismeyen: number;
  stokDisi: number;
  /** urunId → stok değişimi (eksi: düşüş) */
  stok: Map<string, number>;
  eslesmeyen: Map<string, { kod: string; ad: string; adet: number; barkod?: string; stokKodu?: string }>;
  fazlaSatis: { id: string; urunId: string; adet: number }[];
  durumDegisen: { id: string; eski: PyDurum; yeni: PyDurum }[];
  /** İlk kez görülen (stok başlangıcından sonraki) siparişlerin kayıt kimlikleri — bildirim ve otomatik işler için */
  yeniIdler: string[];
}
export interface Birlesim { kayitlar: PazaryeriSiparisi[]; ozet: BirlesimOzeti }

/** Karışık pakette en erken aktif aşama, hâlâ işlem bekleyen kalemi görünür tutar. */
export function paketDurumu(kalemler: Pick<PazaryeriKalem, 'durum'>[]): PyDurum {
  const d = kalemler.map((k) => k.durum);
  if (d.every((x) => x === d[0])) return d[0]!;
  const aktif = d.filter((x) => STOK_AKTIF.has(x));
  if (aktif.length) return aktif.sort((a, b) => SIRA.indexOf(a) - SIRA.indexOf(b))[0]!;
  return d.find((x) => DONUS.has(x)) ?? d[0]!;
}

/** Kalemin stok durumunu sipariş durumuna göre ilerletir; `stok` haritası mağazadaki güncel stoğu taşır ve değiştirilir */
export function kalemStokUygula(
  k: PazaryeriKalem, stokDisi: boolean, stok: Map<string, number>, degisim: Map<string, number>,
  ayrilan: ReadonlyMap<string, number> = new Map(), oncekiAdet = k.adet, eksigiTamamla = false,
): { eksik: number } {
  if (!k.urunId || stokDisi) return { eksik: 0 };
  const mevcut = stok.get(k.urunId);
  if (mevcut === undefined) return { eksik: 0 }; // ürün katalogdan silinmiş
  if (STOK_AKTIF.has(k.durum) && k.stok !== 'hasarli') {
    const dahaOnceDusulen = k.dusulen;
    const eldeki = Math.max(0, mevcut - (ayrilan.get(k.urunId) ?? 0));
    // Kısmi iadede depoya dönen/ayrılan adet artık bu siparişte değildir; eksik stok ya da yeniden düşüm sayılmaz
    const gereken = Math.max(0, k.adet - (k.iadeAdet ?? 0));
    const istenen = k.stok !== 'dusuldu' || eksigiTamamla ? gereken - dahaOnceDusulen : k.adet - oncekiAdet;
    const hedef = kargoyaCikti(k) ? Math.max(gereken, dahaOnceDusulen) : gereken;
    k.dusulen = Math.min(hedef, dahaOnceDusulen + Math.min(eldeki, Math.max(0, istenen)));
    const fark = dahaOnceDusulen - k.dusulen;
    stok.set(k.urunId, mevcut + fark);
    degisim.set(k.urunId, (degisim.get(k.urunId) ?? 0) + fark);
    k.stok = 'dusuldu';
    k.eksik = Math.max(0, gereken - k.dusulen);
    return { eksik: k.eksik };
  }
  if (GERI_EKLE.has(k.durum) && k.stok === 'dusuldu' && !k.donusKontrolu) {
    stok.set(k.urunId, mevcut + k.dusulen);
    degisim.set(k.urunId, (degisim.get(k.urunId) ?? 0) + k.dusulen);
    k.stok = 'geri-alindi';
    k.dusulen = 0;
    k.eksik = 0;
  }
  return { eksik: 0 };
}

/** İade gelen ürün kontrol edilmeyi bekliyor mu (stok düşülmüş, sipariş iade/teslim edilemedi) */
export const kalemIadeBekliyor = (k: PazaryeriKalem) => (DONUS.has(k.durum) || k.donusKontrolu === true) && k.stok === 'dusuldu' && k.dusulen > 0;
export const iadeBekliyor = (s: PazaryeriSiparisi) => s.kalemler.some(kalemIadeBekliyor);
export const eslesmeyenVar = (s: PazaryeriSiparisi) => !s.stokDisi && s.kalemler.some((k) => !k.urunId && STOK_AKTIF.has(k.durum));
export const fazlaSatisVar = (s: PazaryeriSiparisi) => s.kalemler.some((k) => k.eksik > 0 && STOK_AKTIF.has(k.durum));
export const satisMi = (s: Pick<PazaryeriSiparisi, 'durum'>) => SATIS_DURUMLARI.has(s.durum);
/** Satış sayılan kalemlerin tutarı (kısmi iptalde iptal kalem düşer) */
export const satisTutari = (s: PazaryeriSiparisi) => {
  const kalem = s.kalemler.filter((k) => SATIS_DURUMLARI.has(k.durum));
  if (kalem.length === s.kalemler.length) return s.toplam;
  return kalem.reduce((t, k) => t + k.tutar, 0);
};

const karsilastir = (s: PazaryeriSiparisi) => JSON.stringify({ ...s, surum: 0, sonAktarim: '', ilkAktarim: '' });

const eskiVeri = (g: GelenSiparis, s: PazaryeriSiparisi, kaynak: 'api' | 'excel') =>
  (kaynak === 'excel' && s.kaynak === 'api') || Boolean(s.kanalGuncelleme &&
    (!g.guncelleme || Date.parse(g.guncelleme) < Date.parse(s.kanalGuncelleme)));

/**
 * Kanalın gecikmeli/eski cevabı doğrulanmış durumu geri almasın (QA02-010). Zaman damgası olan kayıtlar eskiVeri() ile zaten
 * korunur; burada damgasız gelen (ör. Hepsiburada) cevaplar korunur. Meşru geçişler serbesttir: teslim → iade, hazırlanıyor → iptal,
 * hazırlanıyor → yeni (paket bozma). Kesin kanıt, önceki kayıttan daha yeni zaman damgasıdır.
 */
export function durumKorunsunMu(eski: PyDurum, yeni: PyDurum, dahaYeniDamga: boolean): boolean {
  if (eski === yeni) return false;
  if (eski === 'teslim-edildi') return STOK_AKTIF.has(yeni);
  if (eski === 'kargoda') return STOK_AKTIF.has(yeni) && yeni !== 'teslim-edildi' && !dahaYeniDamga;
  if (eski === 'iptal' || eski === 'bolundu' || DONUS.has(eski)) return STOK_AKTIF.has(yeni) && !dahaYeniDamga;
  return yeni === 'bilinmiyor' && STOK_AKTIF.has(eski) && eski !== 'onay-bekliyor' && !dahaYeniDamga;
}

const kargoyaCikti = (k: PazaryeriKalem) => k.donusKontrolu || k.durum === 'kargoda' || k.durum === 'teslim-edildi' || DONUS.has(k.durum);

/**
 * Gelen siparişleri mevcut kayıtlarla birleştirir ve stok planını çıkarır. Girdileri değiştirmez.
 * `mevcut`: kimliğe göre kayıtlar (aynı sipariş numaralı eski kayıt da bulunabilsin diye `siparisNoIle` ayrıca verilir).
 */
export function birlestir(
  gelenler: GelenSiparis[],
  mevcut: Map<string, PazaryeriSiparisi>,
  magaza: Pick<Magaza, 'urunler'> & Partial<Pick<Magaza, 'setler'>>,
  ayar: EnvanterAyarlari,
  kaynak: 'api' | 'excel',
  simdi = new Date().toISOString(),
  siparisNoIle: Map<string, PazaryeriSiparisi[]> = new Map(),
  ayrilan: ReadonlyMap<string, number> = new Map(),
  zorunluStokDisi = false,
  /** Kaydın geldiği ortam ve satıcı hesabı (API aktarımında). Test kaydı gerçek kayıtla aynı anahtarı hiç kullanmaz. */
  kaynakBilgisi: { ortam?: 'canli' | 'test'; hesap?: string } = {},
): Birlesim {
  const stok = new Map(magaza.urunler.map((u) => [u.id, u.stok]));
  const dizin = urunDizini(magaza, ayar);
  const ozet: BirlesimOzeti = { yeni: 0, guncellenen: 0, degismeyen: 0, stokDisi: 0, stok: new Map(), eslesmeyen: new Map(), fazlaSatis: [], durumDegisen: [], yeniIdler: [] };
  const kayitlar: PazaryeriSiparisi[] = [];
  const sonGelenler = new Map<string, GelenSiparis>();
  const { ortam, hesap } = kaynakBilgisi;
  const testMi = ortam === 'test';
  const kimlikAl = (kanal: Kanal, anahtar: string) => pazaryeriKimligi(kanal, testMi ? 'TEST.' + anahtar : anahtar);
  /** Aynı numara başka ortamda/hesapta da bulunabilir: o kayıt bu siparişin eski hâli değildir. */
  const ayniKaynak = (s: PazaryeriSiparisi) => {
    const o = kayitOrtami(s);
    if (ortam && o !== 'bilinmiyor' && o !== ortam) return false;
    return !(hesap && s.hesap && s.hesap !== hesap);
  };
  for (const g of gelenler) {
    const id = kimlikAl(g.kanal, g.anahtar);
    const onceki = sonGelenler.get(id);
    if (!onceki || (g.guncelleme && (!onceki.guncelleme || g.guncelleme > onceki.guncelleme))) sonGelenler.set(id, g);
  }
  const bolundu = (g: GelenSiparis) => durumCoz(g.hamDurum, g.kanal) === 'bolundu';
  const sirali = [...sonGelenler.values()]
    .sort((a, b) => Number(bolundu(b)) - Number(bolundu(a)) || a.tarih.localeCompare(b.tarih));
  const islenen = new Set<string>();
  for (const g of sirali) {
    let id = kimlikAl(g.kanal, g.anahtar);
    let eski = mevcut.get(id);
    if (eski && !ayniKaynak(eski)) {
      // Numara aynı ama ortam/hesap farklı: ayrı kayıt olarak tutulur, var olan kaydın üstüne yazılmaz
      id = pazaryeriKimligi(g.kanal, [testMi ? 'TEST' : 'CANLI', hesap, g.anahtar].filter(Boolean).join('.'));
      eski = mevcut.get(id);
    }
    if (!eski) {
      // Bir taraf paket numarasız geldiyse aynı sipariş numaralı kaydı güncelle (Excel ↔ API karışık kullanım)
      const ayni = (siparisNoIle.get(g.kanal + ':' + g.siparisNo) ?? []).filter((x) => ayniKaynak(x) && (!g.paketNo || !x.paketNo));
      if (ayni.length === 1) { eski = ayni[0]; id = eski!.id; }
    }
    if (islenen.has(id)) continue; // aynı dosyada iki kez
    islenen.add(id);
    if (eski && eskiVeri(g, eski, kaynak)) { ozet.degismeyen++; continue; }
    for (const asilPaket of g.asilPaketler ?? []) {
      const asilId = kimlikAl(g.kanal, asilPaket);
      if (asilId === id) continue;
      const asil = mevcut.get(asilId);
      if (!asil?.kalemler.some((k) => STOK_AKTIF.has(k.durum) && k.dusulen > 0)) continue;
      const yenilenen = kayitlar.find((s) => s.id === asilId);
      if (yenilenen?.durum !== 'bolundu') throw new Error(`${g.siparisNo} numaralı siparişin önceki paketinin durumu henüz doğrulanmadı.`);
    }
    const kanalAyar = ayar.kanallar[g.kanal];
    const baslangic = kanalAyar.stokBaslangic ? Date.parse(kanalAyar.stokBaslangic) : Date.parse(simdi);
    const stokDisi = zorunluStokDisi || testMi || (eski ? eski.stokDisi : Date.parse(g.tarih) < baslangic);
    const dahaYeniDamga = Boolean(g.guncelleme && eski?.kanalGuncelleme && Date.parse(g.guncelleme) > Date.parse(eski.kanalGuncelleme));
    let cakisma: string | undefined;
    const paketHam = g.hamDurum;
    const paketHal = durumCoz(paketHam, g.kanal);
    const gercekPaketDurumu = kaynak === 'api' && g.kanal === 'trendyol';
    const paketKapandi = gercekPaketDurumu && (GERI_EKLE.has(paketHal) || DONUS.has(paketHal));
    // Set ilanı satırları parçalarına ayrılır; stok, maliyet ve kâr parça bazında yürür (lib/setIlan.ts)
    const acilan = setKalemleriniAc(g.kalemler, eski, g.kanal, magaza, ayar);
    const eskiKalemler = (eski?.kalemler ?? []).filter((e) => !(e.satirId && acilan.kapanan.has(e.satirId)));
    const birlesik = new Map<string, GelenKalem & { durum: PyDurum }>();
    for (const k of acilan.kalemler) {
      const kalemHal = durumCoz(k.hamDurum ?? paketHam, g.kanal);
      const paketIleride = gercekPaketDurumu && STOK_AKTIF.has(kalemHal) && SIRA.indexOf(paketHal) > SIRA.indexOf(kalemHal);
      const durum = paketKapandi || paketIleride ? paketHal : kalemHal;
      const anahtar = k.satirId ? `satir:${encodeURIComponent(k.satirId)}` : `${kalemKodu(k)}|${durum}`;
      const v = birlesik.get(anahtar);
      if (!v) birlesik.set(anahtar, { ...k, durum });
      else if (!k.satirId) {
        v.adet += k.adet; v.tutar += k.tutar;
        if (k.kanalIndirimi) v.kanalIndirimi = (v.kanalIndirimi ?? 0) + k.kanalIndirimi;
        if (k.saticiIndirimi) v.saticiIndirimi = (v.saticiIndirimi ?? 0) + k.saticiIndirimi;
      }
      else if (v.adet !== k.adet || v.durum !== durum || kalemKodu(v) !== kalemKodu(k) || v.tutar !== k.tutar) {
        throw new Error(`${g.siparisNo} numaralı siparişin satırları çelişiyor.`);
      }
    }
    const kullanilan = new Set<PazaryeriKalem>();
    const eslesen = new Map<string, PazaryeriKalem>();
    for (const [anahtar, k] of birlesik) {
      const e = eskiKalemler.find((s) => !kullanilan.has(s) && (s.anahtar === anahtar ||
        (k.satirId ? k.satirId === s.satirId : !s.satirId && s.durum === k.durum && kalemKodu(s) === kalemKodu(k))));
      if (e) { kullanilan.add(e); eslesen.set(anahtar, e); }
    }
    for (const [anahtar, k] of birlesik) {
      if (eslesen.has(anahtar)) continue;
      const kod = kalemKodu(k);
      const adaylar = eskiKalemler.filter((e) => !kullanilan.has(e) && (!k.satirId || !e.satirId) && kalemKodu(e) === kod);
      if (!adaylar.length) continue;
      const rakipler = [...birlesik].filter(([a, satir]) => !eslesen.has(a) && kalemKodu(satir) === kod);
      if (adaylar.length !== 1 || rakipler.length !== 1) throw new Error(`${g.siparisNo} numaralı siparişte aynı ürüne ait satırlar doğrulanamadı.`);
      const e = adaylar[0]!;
      kullanilan.add(e);
      eslesen.set(anahtar, e);
    }
    const plan: { kalem: PazaryeriKalem; onceki?: PazaryeriKalem }[] = [];
    for (const [anahtar, gelenKalem] of birlesik) {
      const e = eslesen.get(anahtar);
      // Doğrulanmış durum, damgasız/eski cevapla geri alınmaz; çelişki mutabakat için kayda yazılır
      // Kanalın kabul ettiği iade (kanalIadeId) paket durumu "teslim edildi" kalsa da iade kalır; bu bir çelişki sayılmaz
      const kanalIadesi = Boolean(e?.kanalIadeId && DONUS.has(e.durum) && STOK_AKTIF.has(gelenKalem.durum));
      const korunsun = kanalIadesi || Boolean(e && kaynak === 'api' && durumKorunsunMu(e.durum, gelenKalem.durum, dahaYeniDamga));
      if (korunsun && !kanalIadesi) cakisma ??= `${gelenKalem.hamDurum ?? paketHam} (${PY_DURUM_ADLARI[gelenKalem.durum]})`;
      const k = korunsun ? { ...gelenKalem, durum: e!.durum, hamDurum: e!.hamDurum ?? gelenKalem.hamDurum } : gelenKalem;
      const donusKontrolu = GERI_EKLE.has(k.durum) && e && kargoyaCikti(e) ? true : undefined;
      const degisti = e && (e.barkod && k.barkod && e.barkod !== k.barkod || e.stokKodu && k.stokKodu && e.stokKodu !== k.stokKodu);
      if (degisti && e.dusulen > 0) throw new Error(`${g.siparisNo} numaralı siparişin ürün kodu değişti. Kanal kaydını kontrol edin.`);
      const eslesenUrunId = (!degisti ? e?.urunId : undefined) ?? k.setParca?.urunId ?? urunEsle(k, magaza, ayar, g.kanal, dizin)?.id;
      const kanalIlan = eslesenUrunId ? ayar.kanallar[g.kanal].ilanlar[eslesenUrunId] : undefined;
      // Satış anı komisyonu (QA-01 P0-02 + STAB-01): kanalın kalemde bildirdiği oran her zaman önce gelir; o yoksa yalnız
      // sipariş ilk 72 saatte aktarılıyorsa ve oran siparişten SONRA değişmediyse ürünün kanal oranı sabitlenir.
      const siparisAni = Date.parse(g.tarih);
      const taze = Number.isFinite(siparisAni) && Math.abs(Date.parse(simdi) - siparisAni) <= 72 * 3_600_000;
      const urunKaydi = eslesenUrunId ? ayar.kanallar[g.kanal].urunler[eslesenUrunId] : undefined;
      const degisimAni = urunKaydi?.komisyonDegisim ? Date.parse(urunKaydi.komisyonDegisim) : NaN;
      const degisimSonrasi = Number.isFinite(degisimAni) && Number.isFinite(siparisAni) && siparisAni < degisimAni;
      const urunOrani = taze && !degisimSonrasi ? urunKaydi?.komisyonBp : undefined;
      const komisyon = e?.komisyonBp !== undefined && (e.komisyonKaynagi === 'kanal' || k.komisyonBp === undefined)
        ? { komisyonBp: e.komisyonBp, komisyonKaynagi: e.komisyonKaynagi, komisyonAn: e.komisyonAn }
        : k.komisyonBp !== undefined
          ? { komisyonBp: k.komisyonBp, komisyonKaynagi: 'kanal' as const, komisyonAn: simdi }
          : urunOrani !== undefined
            ? { komisyonBp: urunOrani, komisyonKaynagi: 'urun-orani' as const, komisyonAn: simdi }
            : {};
      const kalem = PazaryeriKalemSema.parse({
        anahtar, satirId: k.satirId ?? e?.satirId, barkod: k.barkod ?? e?.barkod, stokKodu: k.stokKodu ?? e?.stokKodu,
        ad: k.ad.slice(0, 300), adet: k.adet, tutar: k.tutar, durum: k.durum, hamDurum: k.hamDurum,
        kanalIndirimi: k.kanalIndirimi ?? e?.kanalIndirimi, saticiIndirimi: k.saticiIndirimi ?? e?.saticiIndirimi,
        ...komisyon,
        komisyonTutari: e?.komisyonTutari ?? k.komisyonTutari,
        kdvOrani: k.kdvOrani ?? e?.kdvOrani ?? (kanalIlan ? kanalIlan.kdv : undefined),
        desi: k.desi ?? e?.desi ?? kanalIlan?.desi,
        urunId: eslesenUrunId, set: k.setParca?.set ?? e?.set,
        iadeAdet: e?.iadeAdet, iadeTarihi: e?.iadeTarihi, iadeler: e?.iadeler,
        stok: e?.stok ?? 'yok', dusulen: e?.dusulen ?? 0, eksik: e?.eksik ?? 0,
        donusKontrolu: donusKontrolu ?? (korunsun ? e?.donusKontrolu : undefined),
        kanalIadeId: e?.kanalIadeId,
      });
      plan.push({ kalem, onceki: e });
    }
    for (const e of eskiKalemler) if (!kullanilan.has(e)) {
      const donusKontrolu = GERI_EKLE.has(paketHal) && kargoyaCikti(e) ? true : e.donusKontrolu;
      plan.push({ kalem: paketKapandi ? { ...e, durum: paketHal, donusKontrolu } : { ...e }, onceki: e });
    }
    // Aynı paketin iptal satırları, yeni satır stok ayırmadan önce işlenir.
    const stokSirasi = [...plan].sort((a, b) => Number(GERI_EKLE.has(b.kalem.durum)) - Number(GERI_EKLE.has(a.kalem.durum)));
    for (const { kalem: k, onceki } of stokSirasi) {
      const { eksik } = kalemStokUygula(k, stokDisi, stok, ozet.stok, ayrilan, onceki?.adet);
      if (eksik) ozet.fazlaSatis.push({ id, urunId: k.urunId!, adet: eksik });
      if (!k.urunId && STOK_AKTIF.has(k.durum) && !stokDisi) {
        const kod = kalemKodu(k);
        const v = ozet.eslesmeyen.get(kod);
        if (v) v.adet += k.adet; else ozet.eslesmeyen.set(kod, { kod, ad: k.ad, adet: k.adet, barkod: k.barkod, stokKodu: k.stokKodu });
      }
    }
    const kalemler = plan.map(({ kalem }) => kalem);
    const durum = paketDurumu(kalemler);
    const toplam = g.toplam ?? kalemler.reduce((t, k) => t + k.tutar, 0);
    const kayit = PazaryeriSiparisSema.parse({
      id, kanal: g.kanal, siparisNo: g.siparisNo, paketNo: g.paketNo ?? eski?.paketNo, tarih: g.tarih, durum, hamDurum: cakisma && eski ? eski.hamDurum : paketHam,
      ortam: ortam ?? eski?.ortam, hesap: hesap ?? eski?.hesap,
      durumCakismasi: cakisma ? { gelen: cakisma.slice(0, 120), tarih: eski?.durumCakismasi?.gelen === cakisma.slice(0, 120) ? eski.durumCakismasi.tarih : simdi } : undefined,
      musteri: g.musteri?.slice(0, 120) ?? eski?.musteri, il: g.il ?? eski?.il, ilce: g.ilce ?? eski?.ilce,
      kargoFirma: g.kargoFirma ?? eski?.kargoFirma, kargoTakip: g.kargoTakip ?? eski?.kargoTakip,
      sonKargoTarihi: g.sonKargoTarihi ?? eski?.sonKargoTarihi, toplam, kalemler, kaynak, stokDisi,
      ilkAktarim: eski?.ilkAktarim ?? simdi, sonAktarim: simdi, not: eski?.not, kanalGuncelleme: g.guncelleme ?? eski?.kanalGuncelleme,
      gecmis: eski?.gecmis ?? [], surum: eski?.surum ?? 0, fatura: g.fatura ?? eski?.fatura,
      indirimler: g.indirimler ?? eski?.indirimler,
      kanalFatura: g.faturaLink
        ? { link: g.faturaLink, tarih: eski?.kanalFatura?.link === g.faturaLink ? eski.kanalFatura.tarih : simdi }
        : eski?.kanalFatura,
      kanalFaturaYuklu: g.faturaYuklu ? (eski?.kanalFaturaYuklu ?? simdi) : eski?.kanalFaturaYuklu,
    });
    if (!eski || eski.durum !== durum) {
      // Tanınmayan durumda kanalın ham durum adı geçmişe yazılır: eşleme tablosu buna göre genişletilir.
      const hamlar = durum === 'bilinmiyor' ? [...new Set([paketHam, ...g.kalemler.map((k) => k.hamDurum)].filter(Boolean))].join(' / ').slice(0, 120) : '';
      const not = eski ? `${PY_DURUM_ADLARI[eski.durum]} → ${PY_DURUM_ADLARI[durum]}` : (kaynak === 'api' ? 'API ile alındı' : 'Excel ile yüklendi');
      kayit.gecmis.push({ tarih: simdi, durum, not: hamlar ? `${not} (${KANALLAR[g.kanal]} durumu: ${hamlar})` : not });
      if (eski) ozet.durumDegisen.push({ id, eski: eski.durum, yeni: durum });
    }
    if (cakisma && eski && !eski.durumCakismasi) {
      kayit.gecmis.push({ tarih: simdi, durum, not: `${KANALLAR[g.kanal]} daha eski bir durum bildirdi (${cakisma}); “${PY_DURUM_ADLARI[eski.durum]}” korundu, satıcı panelinden doğrulayın`.slice(0, 300) });
    }
    if (stokDisi && !eski) ozet.stokDisi++;
    if (!eski) { ozet.yeni++; kayitlar.push(kayit); if (!kayit.stokDisi) ozet.yeniIdler.push(kayit.id); }
    else if (karsilastir(kayit) !== karsilastir(eski)) { ozet.guncellenen++; kayitlar.push(kayit); }
    else ozet.degismeyen++;
  }
  for (const [id, d] of ozet.stok) if (d === 0) ozet.stok.delete(id);
  return { kayitlar, ozet };
}

/** Panel işlemi sonrası tek kaydın stok planı (iade kararı, ürün eşleştirme): kayıt kopyası + stok değişimi */
export function kayitStokPlani(s: PazaryeriSiparisi, magaza: Pick<Magaza, 'urunler'>, ayrilan: ReadonlyMap<string, number> = new Map()): { kayit: PazaryeriSiparisi; stok: Map<string, number>; fazla: number } {
  const kayit = structuredClone(s);
  const stok = new Map(magaza.urunler.map((u) => [u.id, u.stok]));
  const degisim = new Map<string, number>();
  let fazla = 0;
  for (const k of kayit.kalemler) fazla += kalemStokUygula(k, kayit.stokDisi, stok, degisim, ayrilan, k.adet, true).eksik;
  for (const [id, d] of degisim) if (d === 0) degisim.delete(id);
  return { kayit, stok: degisim, fazla };
}

type IlanKaydi = { satista: boolean; kod?: string; bildirilen?: number; sonHedef?: number; tarih?: string };
/** Ürünün verilen koddaki ilan kaydı: ana ilan ya da aynı ürünün ek ilanı (QA02 EK-01). */
export function ilanKaydi(a: Pick<KanalAyari, 'urunler'> & Partial<Pick<KanalAyari, 'setIlanlari'>>, urunId: string, kod: string): IlanKaydi | undefined {
  if (urunId.startsWith(SET_ON)) {
    const s = a.setIlanlari?.[urunId.slice(SET_ON.length)];
    return s?.kod === kod ? s : undefined;
  }
  const u = a.urunler[urunId];
  if (!u) return undefined;
  return u.kod === kod ? u : u.ekIlanlar?.find((e) => e.kod === kod);
}
/** Kanalda stoğu ortak tutulan bütün ilan kodları (ana + ek) */
/**
 * Sonucu beklenen stok isteği bu ürünü ya da ilan kodunu kapsıyor mu? Bağlantı yalnız o ürün için bekler: sonuçlandırma adımı
 * yalnız gönderilen kalemlere yazar (pazaryeriSenkron.ts). Eskiden tek bir ilanın bekleyen isteği bütün kanalın eşleştirmesini kilitliyordu.
 */
export const stokOnayiBekliyor = (a: Pick<KanalAyari, 'bekleyenStok'>, urunId?: string, ...kodlar: (string | undefined)[]): boolean =>
  Boolean(a.bekleyenStok?.kalemler.some((x) => x.urunId === urunId || kodlar.some((kod) => kod && kodNormal(kod) === kodNormal(x.kod))));

/** Satışa açık bağlı kod kanalda hiç okunamadı: ilan yok, onaysız ya da kod yanlış. Kanal hiç eşitlenmediyse karar verilmez. */
export const ilanBulunamadi = (a: Pick<KanalAyari, 'sonApi' | 'sonOtomatikApi'>, e?: Pick<KanalAyari['urunler'][string], 'kod' | 'satista' | 'bildirilen'>): boolean =>
  Boolean(e?.kod && e.satista && e.bildirilen === undefined && (a.sonOtomatikApi || a.sonApi));

/** Eşleştirme geçmişine kayıt ekler (en yeni 500 tutulur). Ayar güncelleme fonksiyonunun içinde çağrılır. */
export function eslesmeGecmisiYaz(a: Pick<EnvanterAyarlari, 'eslesmeGecmisi'>, kayit: Omit<EnvanterAyarlari['eslesmeGecmisi'][number], 'tarih'> & { tarih?: string }) {
  a.eslesmeGecmisi = [...(a.eslesmeGecmisi ?? []), { tarih: new Date().toISOString(), ...kayit }].slice(-500);
}

export const ilanKodlari = (u: Pick<KanalAyari['urunler'][string], 'kod' | 'ekIlanlar'>): string[] =>
  [u.kod, ...(u.ekIlanlar ?? []).map((e) => e.kod)].filter((x): x is string => !!x);

/**
 * "Kanaldan kaldır" istenen ürünlerin bağlantısını, kanalda satılabilir adet kalmadığı görülünce kaldırır. Önce kaldırılsaydı
 * kanalda açık kalan adet satılır, panel stoğu düşmezdi. Kod → ürün eşleşmesi (eslesmeler) durur: eski siparişler okunur.
 */
export function kaldirilanlariAyir(a: KanalAyari): string[] {
  const kalkan: string[] = [];
  for (const [id, e] of Object.entries(a.urunler)) {
    if (!e.kaldir || stokOnayiBekliyor(a, id, ...ilanKodlari(e))) continue;
    const sifir = (x: { kod?: string; bildirilen?: number }) => x.bildirilen === 0 || ilanBulunamadi(a, { kod: x.kod, satista: true, bildirilen: x.bildirilen });
    if (![e, ...(e.ekIlanlar ?? [])].every(sifir)) continue;
    a.urunler[id] = { satista: false };
    kalkan.push(id);
  }
  return kalkan;
}

/** Pazaryerine yazılması gereken stok: gerçek stok − güvenlik payı (0'ın altına inmez) */
export const kanalHedefStok = (stok: number, a: KanalAyari) => Math.max(0, stok - a.guvenlikPayi);

/** Ürünün bu kanaldaki satış limiti (tavan); tanımsızsa undefined */
export const kanalStokTavani = (a: Pick<KanalAyari, 'urunler'>, urunId: string): number | undefined => {
  const t = a.urunler[urunId]?.stokTavani;
  return t !== undefined && t > 0 ? t : undefined;
};

/**
 * Ürün ilanına yazılacak adet (tek kaynak): satılabilir − güvenlik payı, ürüne kanal satış limiti verildiyse en fazla o kadar.
 * Depodaki gerçek adet değişmez; limit yalnız kanala bildirilen adedi sınırlar (STAB-01 §3).
 */
export const kanalUrunHedefStok = (satilabilir: number, a: KanalAyari, urunId: string): number => {
  const h = kanalHedefStok(satilabilir, a);
  const t = kanalStokTavani(a, urunId);
  return Math.min(20_000, t === undefined ? h : Math.min(h, t));
};

/**
 * Stok ekranındaki "Kanal satış limiti" formunu ayar kopyasına uygular. Boş değer limiti kaldırır. Yalnız o kanalda ilanı bağlı
 * ürüne limit verilir. Döner: değişen satır sayısı. Hatalı girdide hiçbir satır yazılmaz (DogrulamaHatasi yerine mesaj listesi).
 */
export function stokTavaniUygula(
  a: Pick<EnvanterAyarlari, 'kanallar'>,
  girdiler: readonly { kanal: Kanal; urunId: string; deger: string; onceki?: string }[],
): { degisen: number; hatalar: string[]; atlanan: { kanal: Kanal; urunId: string }[] } {
  const hatalar: string[] = [];
  const atlanan: { kanal: Kanal; urunId: string }[] = [];
  const yazilacak: { kanal: Kanal; urunId: string; tavan?: number }[] = [];
  for (const g of girdiler) {
    const e = a.kanallar[g.kanal]?.urunler[g.urunId];
    const ham = g.deger.trim();
    const guncel = String(e?.stokTavani ?? '');
    if (ham === g.onceki || ham === guncel) continue;
    if (g.onceki !== undefined && (!e?.kod || g.onceki !== guncel)) {
      atlanan.push({ kanal: g.kanal, urunId: g.urunId });
      continue;
    }
    if (!ham) { if (e?.stokTavani !== undefined) yazilacak.push({ kanal: g.kanal, urunId: g.urunId }); continue; }
    if (!/^\d{1,5}$/.test(ham) || Number(ham) < 1 || Number(ham) > 20_000) { hatalar.push(`${KANALLAR[g.kanal]} satış limiti 1 ile 20.000 arasında tam sayı olmalı (boş = limitsiz).`); continue; }
    if (!e?.kod) { hatalar.push(`${KANALLAR[g.kanal]}’da ilanı bağlı olmayan ürüne limit verilemez.`); continue; }
    if (e.stokTavani !== Number(ham)) yazilacak.push({ kanal: g.kanal, urunId: g.urunId, tavan: Number(ham) });
  }
  if (hatalar.length) return { degisen: 0, hatalar: [...new Set(hatalar)], atlanan };
  for (const y of yazilacak) {
    const e = a.kanallar[y.kanal].urunler[y.urunId]!;
    if (y.tavan === undefined) delete e.stokTavani; else e.stokTavani = y.tavan;
    // Önceki hedefe göre "kanalda doğal azalış" sayılmasın: yeni limit bir sonraki eşitlemede kanala yazılır
    delete e.sonHedef;
  }
  return { degisen: yazilacak.length, hatalar, atlanan };
}
