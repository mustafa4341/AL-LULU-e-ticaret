import { z } from 'astro/zod';
import { bosIseVarsayilan } from './zodUyum';
import type { Siparis } from './sema';
import type { PazaryeriSiparisi } from './pazaryeri';
import { iadeEdildi, IADE_ISLEMI } from './siparisAkisi';

export const BELGE_TURLERI = {
  ozet: 'Sipariş özeti', fis: 'Paket içi sipariş fişi', paket: 'Paketleme listesi', iade: 'İade talep formu',
} as const;
/** Belgenin üstünde yazan başlık */
export const BELGE_BASLIKLARI = {
  ozet: 'Sipariş Özeti', fis: 'Sipariş Fişi', paket: 'Paketleme Listesi', iade: 'İade Talep Formu',
} as const;
export const BELGE_DURUMLARI = {
  hazirlaniyor: 'Hazırlanıyor', duzenlendi: 'Düzenlendi', gonderildi: 'Gönderildi', hata: 'Hata oluştu', iptal: 'İptal (yenisi düzenlendi)',
} as const;
/** Etkin (geçerli) belge: iptal ve hata kayıtları sayılmaz */
export const belgeGecerli = (b: { durum: string }) => b.durum === 'duzenlendi' || b.durum === 'gonderildi';
export const GIDER_KATEGORILERI = {
  urun: 'Ürün alış maliyeti', kargo: 'Kargo', paket: 'Ambalaj alımı (tüketimi sipariş kârında)', komisyon: 'Trendyol komisyonu',
  hizmet: 'Pazaryeri hizmet bedeli', reklam: 'Reklam (harcanan)', iade: 'İade ve hasar', diger: 'Diğer',
  'reklam-bakiye': 'Reklam bakiyesi yükleme (henüz gider değil)',
} as const;
/** Elle gider formunda gösterilen dış giderler (pazaryeri komisyon ve hizmet bedelleri ekstreden otomatik çekilir). */
export const MANUEL_GIDER_KATEGORILERI = {
  reklam: 'Reklam ve pazarlama (harcanan tutar)',
  'reklam-bakiye': 'Reklam bakiyesi yükleme (ön ödeme; harcanınca ayrıca “Reklam” girin)',
  paket: 'Koli, patpat, bant alımı (stok; kullanılanı sipariş kârından düşülür)',
  kargo: 'Web kargo faturası (pazaryeri dışı)',
  iade: 'Hasar ve zayi',
  diger: 'Muhasebe, yazılım ve diğer dış giderler',
  urun: 'Toplu mal alım faturası (isteğe bağlı)',
} as const;
export const TRENDYOL_TUTARLARI = {
  brut: 'Brüt satış', indirim: 'Satıcı indirimi', iade: 'İadeler', komisyon: 'Komisyon',
  hizmet: 'Hizmet bedeli', kargo: 'Kargo kesintisi', diger: 'Diğer kesinti', banka: 'Bankaya geçen',
  stopaj: 'E-ticaret stopajı (%1, vergiden mahsup edilir)',
} as const;

export const ISO_GUN = /^\d{4}-\d{2}-\d{2}$/;
export const siparisTuru = z.enum(['ozet', 'fis', 'paket', 'iade']);
export type BelgeTuru = z.infer<typeof siparisTuru>;
const olay = z.object({ tarih: z.string(), islem: z.string() });
const dosya = z.object({ ad: z.string(), tur: z.enum(['application/pdf', 'image/jpeg', 'image/png']), boyut: z.number().int().positive() });
const k = z.number().int().nonnegative().max(1_000_000_000_000);
const tarih = z.string().regex(ISO_GUN);
const gider = z.object({
  id: z.string().uuid(), tarih, tutar: k, not: z.string().max(300),
  kategori: z.enum(['urun', 'kargo', 'paket', 'komisyon', 'hizmet', 'reklam', 'iade', 'diger', 'reklam-bakiye']),
  ek: dosya.optional(), olusturma: z.string(),
  /** Tutarın içindeki indirilebilir KDV (kuruş). Boşsa gider KDV'siz/belgesiz sayılır; KDV otomatik ayrıştırılmaz. */
  kdv: k.optional(),
  /** Faturası işletmede veya muhasebecide, dosyası panele yüklenmedi: KDV'si yine indirilir (13.12) */
  belgeElde: z.boolean().optional(),
  kdvOrani: z.number().int().min(0).max(20).optional(),
  /**
   * Gerçekleşen reklam harcaması önceden yüklenen reklam bakiyesinden düştüyse "reklam-bakiyesi": gider olur ama
   * nakit çıkışı sayılmaz (para yüklemede çıkmıştı). Boşsa giderin ödemesi o gün nakit/banka ile yapılmıştır (QA-01 P0-08).
   */
  odeme: z.enum(['nakit', 'reklam-bakiyesi']).optional(),
});
/** PDF yazı tipi/şablon sürümü; eski sürümle (kutucuklu font) üretilmiş belgeler okunduğunda aynı numarayla yenilenir */
export const BELGE_SABLON_SURUMU = 2;

const belge = z.object({
  id: z.string().uuid(), siparisNo: z.string(), tur: siparisTuru,
  durum: z.enum(['hazirlaniyor', 'duzenlendi', 'gonderildi', 'hata', 'iptal']),
  olusturma: z.string(), guncelleme: z.string(), olaylar: z.array(olay),
  /** Muhasebe sıra numarası, ör. SO-2026-00001 (eski kayıtlarda yok) */
  belgeNo: z.string().max(40).optional(),
  /** Bu belgeye özel not ve "fiyatları gizle" (hediye paketi) seçimi */
  not: z.string().max(400).optional(),
  fiyatGizle: z.boolean().optional(),
  sablonSurumu: z.number().int().optional(),
});
const onek = z.string().trim().toUpperCase().regex(/^[A-Z]{1,5}$/, 'Önek 1–5 harf olmalı');
const notMetni = z.string().max(400);
export const BelgeAyarSema = z.object({
  logo: z.boolean().default(true),
  satici: z.boolean().default(true),
  fisFiyat: z.boolean().default(true),
  barkod: z.boolean().default(true),
  onekler: bosIseVarsayilan(z.object({ ozet: onek.default('SO'), fis: onek.default('SF'), paket: onek.default('PL'), iade: onek.default('IF') })),
  notlar: bosIseVarsayilan(z.object({
    ozet: notMetni.default(''),
    fis: notMetni.default('Bizi tercih ettiğiniz için teşekkür ederiz. Sorularınız için bize WhatsApp’tan yazabilirsiniz.'),
    paket: notMetni.default(''),
    iade: notMetni.default(''),
  })),
});
export type BelgeAyarlari = z.infer<typeof BelgeAyarSema>;
/** İşaretli kuruş: iadede komisyon/indirim/kargo geri döner, eski bir satışın iadesinde bankaya geçen eksi olabilir. */
const ki = z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000);
/** Trendyol cari hesabındaki tek işlem (satış, iade, kesinti…) — aynı işlem tekrar gelirse üstüne yazılır, iki kez sayılmaz. */
const trendyolParca = z.object({
  tarih: z.number().int().nonnegative(), tur: z.string().max(60).optional(), odenen: z.boolean(),
  vade: tarih.optional(),
  brut: ki, indirim: ki, iade: ki, komisyon: ki, hizmet: ki, kargo: ki, diger: ki, banka: ki, stopaj: ki.default(0),
  kaynak: z.object({
    id: z.string().max(120), servis: z.enum(['settlements', 'otherfinancials']), hamTur: z.string().max(120),
    borc: ki, alacak: ki, paraBirimi: z.string().max(12).optional(), vergi: ki.optional(),
    siparisNo: z.string().max(100).optional(), paketNo: z.string().max(100).optional(),
    faturaNo: z.string().max(100).optional(), odemeEmriId: z.string().max(100).optional(),
    duzeltmeId: z.string().max(120).optional(), kalemId: z.string().max(100).optional(),
    adet: z.number().int().positive().optional(),
    altTur: z.enum(['kargo', 'hizmet', 'reklam', 'ceza', 'diger']).optional(),
    durum: z.enum(['islendi', 'mutabakat', 'siniflandirilmadi']),
  }).optional(),
});
const trendyol = z.object({
  id: z.string().min(1).max(100), tarih, brut: ki, indirim: ki, iade: ki, komisyon: ki,
  hizmet: ki, kargo: ki, diger: ki, banka: ki.optional(),
  /** %1 e-ticaret stopajı: hakedişten düşülür ama gider değildir (gelir/kurumlar vergisinden mahsup edilir) */
  stopaj: ki.optional(),
  /** API'den gelen satırlarda işlem kimliğine göre parçalar (sonraki çekimler eski satışı silmeden birleşir) */
  parcalar: z.record(z.string().max(120), trendyolParca).optional(),
});
/** Hepsiburada muhasebe servisinden gelen tek kayıt. tutar/kdv/net kuruş ve işaretsiz; yönü `gelir` belirler. */
const opsMetin = (n: number) => z.string().max(n).optional();
const hbKayit = z.object({
  id: z.string().min(1).max(100), tur: z.string().min(1).max(80), durum: z.string().max(30), gelir: z.boolean(),
  tutar: k, kdv: k, net: k,
  siparisNo: opsMetin(60), paketNo: opsMetin(60), sku: opsMetin(80), urun: opsMetin(300), adet: z.number().int().nonnegative().optional(),
  fatura: opsMetin(80), siparisTarihi: opsMetin(40), faturaTarihi: opsMetin(40), vade: opsMetin(40), odeme: opsMetin(40), aciklama: opsMetin(500),
});
/** Hepsiburada performans servisi: sipariş + ürün bazında hakediş. hakedis işaretli kuruş. */
const hbPerformans = z.object({
  anahtar: z.string().min(1).max(160), siparisNo: z.string().max(60), sku: z.string().max(80), urun: opsMetin(300),
  adet: z.number().int().nonnegative().optional(), birim: k.optional(), hakedis: z.number().int().min(-1e12).max(1e12),
  gelir: k, gider: k, siparisTarihi: opsMetin(40), vade: opsMetin(40),
  kalemler: z.array(z.object({ tur: z.string().max(80), tutar: z.number().int().min(-1e12).max(1e12) })).max(60),
});
/** Kesilen (elle, GİB e-Arşiv Portalı'nda) satış faturası kaydı. Tutarlar kuruş. */
const faturaKaydi = z.object({
  id: z.string().uuid(),
  kanal: z.enum(['web', 'trendyol', 'hepsiburada']),
  /** Web: sipariş no · pazaryeri: kayıt kimliği (trendyol-<paket>) */
  kayit: z.string().min(1).max(120),
  siparisNo: z.string().max(60),
  paketNo: z.string().max(100).optional(),
  no: z.string().trim().min(1).max(40),
  tarih,
  alici: z.string().max(200),
  matrah: k, kdv: k, toplam: k,
  ek: dosya.optional(),
  otomatikIletimKapali: z.boolean().optional(),
  iletim: z.object({
    durum: z.enum(['bekliyor', 'gonderildi', 'elle', 'hata', 'yok']),
    mesaj: z.string().max(500).optional(),
    tarih: z.string().optional(),
    /** Kullanıcı bu faturanın iletilmesini istedi (OPT-02): otomatik tekrar deneme yalnız bunlarda ya da GİB XML'i doğrulanmış faturada */
    istendi: z.boolean().optional(),
    sonuc: z.enum(['isleniyor', 'kabul', 'kanal', 'inceleme', 'kalici', 'gecici']).optional(),
    denemeId: z.string().uuid().optional(),
    denemeSayisi: z.number().int().nonnegative().optional(),
    tekrarZamani: z.string().optional(),
    paketNo: z.string().max(100).optional(),
  }).default({ durum: 'bekliyor' }),
  iptal: z.boolean().default(false),
  /** GİB'deki fiilî iptal tarihi. Eski kayıtlarda bu tarih bilinmeyebilir. */
  iptalTarihi: tarih.optional(),
  olusturma: z.string(),
  /** Kanaldan (Trendyol) alınan faturanın kaynak bağlantısı; dosyası buradan indirilir */
  kanalLink: z.string().max(1000).optional(),
  /** Kanaldan dosya indirmenin son denendiği an (tekrar denemeyi seyreltmek için) */
  kanalDeneme: z.string().optional(),
  /** GİB'in verdiği evrensel belge kimliği (ETTN) — mükerrer kaydı yakalar */
  ettn: z.string().max(40).optional(),
  /**
   * GİB belgesi (UBL-TR XML) yüklendi ve taslakla doğrulandı: imza var, alıcı/tutar/KDV tuttu. XML ayrı saklanır (_finans/fatura-xml).
   * Bu alan yoksa fatura numarası elle girilmiştir (kullanıcı portalda imzalı olduğunu teyit ederek).
   */
  belge: z.object({
    profil: z.string().max(40).optional(), imzali: z.boolean(), dogrulama: z.string(), xmlBoyut: z.number().int().min(1),
    kaydeden: z.string().max(60).optional(),
    xmlSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    zipSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    portalPdfSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    /**
     * GİB portalının "İndir" ZIP'indeki fatura görüntüsü (HTML, GİB'in kendi XSLT çıktısı; 07.12.2026). PDF yoksa kanala bu
     * görüntünün imzalı bağlantısı verilir (Hepsiburada invoiceLink text/html kabul eder; Trendyol seller-invoice-links).
     */
    portalHtmlSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    urun: z.string().max(180).optional(),
    ekUrunSayisi: z.number().int().nonnegative().optional(),
    zipBelgeSayisi: z.number().int().positive().optional(),
  }).optional(),
  /**
   * Fatura kesildikten sonraki iade/iptal için düzenlenen RESMÎ belge kaydı (iade faturası, gider pusulası, faturanın iade bölümü…).
   * Muhasebe düzeltmesi (satışın kârdan düşülmesi) satış defterinde ayrıca yapılır; bu kayıt yalnız belgeyi izler. Fatura silinmez.
   */
  iadeIslemleri: z.array(z.object({
    tarih: z.string(), tur: z.enum(['tam', 'kismi']), yontem: z.enum(['iade-faturasi', 'gider-pusulasi', 'iade-bolumu', 'diger']),
    belgeNo: z.string().max(60).optional(), tutar: k.optional(), not: z.string().max(300).optional(), kaydeden: z.string().max(60).optional(),
    belgeTarihi: tarih.optional(), kdv: k.optional(), islemId: z.string().uuid().optional(),
  })).max(50).default([]),
  /** Numara düzeltme / iptal izi (QA-01 P2-03): eski ve yeni değer, neden, kim, ne zaman. Kayıt silinmez, üstüne yazılmaz. */
  duzeltmeler: z.array(z.object({
    tarih: z.string(), alan: z.enum(['no', 'iptal']), eski: z.string().max(60), yeni: z.string().max(60),
    neden: z.string().max(300), kaydeden: z.string().max(60).optional(),
  })).default([]),
});
export type FaturaKaydi = z.infer<typeof faturaKaydi>;
export const faturaKaydiSema = faturaKaydi;

/*
 * Fatura taslağı (yarı otomatik faturalandırma, 1. aşama — 03.12.2026).
 * Taslağın içeriği her seferinde siparişten yeniden hesaplanır (bkz. lib/faturaTaslak.ts); burada yalnız
 * mağaza sahibinin elle düzelttiği alıcı alanları ve verdiği onay saklanır. Onay, onaylanan içeriğin özetiyle (SHA-256) sabitlenir:
 * sipariş sonradan değişirse özet tutmaz ve onay kendiliğinden geçersiz olur. Taslak resmî fatura değildir; ciroya/KDV'ye girmez.
 */
const taslakMetin = (n: number) => z.string().trim().max(n);
export const TaslakDuzeltmeSema = z.object({
  tip: z.enum(['bireysel', 'kurumsal']).optional(),
  ad: taslakMetin(200).optional(), tckn: taslakMetin(11).optional(),
  firma: taslakMetin(200).optional(), vergiDairesi: taslakMetin(120).optional(), vergiNo: taslakMetin(11).optional(),
  adres: taslakMetin(500).optional(), il: taslakMetin(60).optional(), ilce: taslakMetin(60).optional(),
  /** Satır anahtarı → elle doğrulanmış KDV oranı (kayıtlı oran yok ya da kaynaklar çelişiyorsa) */
  kdv: z.record(z.string().max(120), z.union([z.literal(0), z.literal(1), z.literal(10), z.literal(20)])).optional(),
  /** Henüz kargoya verilmediyse kullanıcının doğruladığı planlanan sevk günü (YYYY-MM-DD); gerçek gönderim tarihiyle karıştırılmaz */
  planliGonderim: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** Siparişte kargo firması yoksa ya da yanlışsa elle seçilen taşıyıcı (Kargo firmaları tablosundaki kod) */
  tasiyiciKod: z.string().max(40).optional(),
  /** Hepsiburada indirimli siparişte kullanıcının HB panelinden teyit ettiği faturalanacak tutar (kuruş) */
  kanalTutarTeyidi: z.number().int().min(0).optional(),
  /** Kurumsal alıcının e-Fatura kayıtlı kullanıcı olup olmadığı (kullanıcı GİB'de sorgulayıp işaretler; otomatik sorgu yok) */
  efatura: z.enum(['kayitli-degil', 'kayitli']).optional(),
});
/** Fatura ayarları: işletmenin e-Fatura durumu ve GİB belgesi doğrulamasında karşılaştırılacak satıcı VKN'si */
export const FaturaAyarSema = z.object({
  /** İşletme e-Fatura kayıtlı kullanıcısı mı (bilinmiyorsa undefined: kurumsal alıcıda temkinli davranılır) */
  efaturaKullanicisi: z.boolean().optional(),
  saticiVkn: z.string().trim().regex(/^(\d{10,11})?$/).optional(),
  /**
   * Satıcının (işletmenin) unvanı ve vergi dairesi — YALNIZ panelde gösterim ve kontrol için (QA-05). Faturaya portal kendi
   * kaydından yazar; bu alanlar GİB'e gönderilmez ve alıcı alanlarına karışmaz. Herkese açık sitede gösterilmez.
   */
  saticiUnvan: z.string().trim().max(200).optional(),
  saticiVergiDairesi: z.string().trim().max(120).optional(),
});
export type TaslakDuzeltme = z.infer<typeof TaslakDuzeltmeSema>;

/**
 * Faturadaki taşıyıcı (kargo firması) bilgisi — 509 Sıra No'lu VUK Genel Tebliği: internet satışında
 * "gönderiyi taşıyanın adı soyadı/unvanı ve VKN/TCKN bilgisi" faturada yer alır. Tek merkezden yönetilir; kayıtlı bilgi
 * kullanıcı kargo faturasıyla karşılaştırıp doğrulayana kadar fatura onayı verilmez.
 */
export const TasiyiciSema = z.object({
  kod: z.string().regex(/^[a-z0-9-]{2,40}$/),
  ad: z.string().trim().min(2).max(80),
  unvan: z.string().trim().max(200).default(''),
  vkn: z.string().trim().regex(/^(\d{10,11})?$/).default(''),
  vergiDairesi: z.string().trim().max(120).default(''),
  /** Kanalın / sipariş kaydının kullandığı adlarla eşleşme (sade yazımla "içerir"): ör. dhl, mng */
  adlar: z.array(z.string().trim().min(2).max(40)).max(12).default([]),
  kaynak: z.string().max(400).default(''),
  /** Kullanıcının kargo faturasıyla karşılaştırıp doğruladığı an; unvan/VKN değişince silinir */
  dogrulama: z.object({ tarih: z.string(), belge: z.string().trim().max(80), kaydeden: z.string().max(60).optional() }).optional(),
  guncelleme: z.string().optional(),
});
export type Tasiyici = z.infer<typeof TasiyiciSema>;
const taslakSatiri = z.object({
  ad: z.string().max(220), adet: z.number().int().min(1), kdvOrani: z.number().int().min(0).max(20),
  dahil: z.number().int(), haric: z.number().int(), kdv: z.number().int(),
  /** İndirimsiz satır tutarı (KDV dahil, kuruş). Yalnız indirim varsa yazılır: GİB'e "iskonto" olarak aktarılır (QA-04 referans zigon faturası). */
  brut: z.number().int().positive().optional(),
});
/** Onay anında sabitlenen içerik (GİB'e aktarılacak olan budur). Fatura kaydedilince yer kaplamasın diye silinir, özeti kalır. */
export const TaslakIcerikSema = z.object({
  kanal: z.enum(['web', 'trendyol', 'hepsiburada']), siparisNo: z.string().max(60), paketNo: z.string().max(60).optional(),
  belgeTuru: z.literal('e-arsiv'),
  alici: z.object({
    tip: z.enum(['bireysel', 'kurumsal']), ad: z.string().max(200), tckn: z.string().max(11).optional(),
    firma: z.string().max(200).optional(), vergiDairesi: z.string().max(120).optional(), vergiNo: z.string().max(11).optional(),
    adres: z.string().max(600), il: z.string().max(60).optional(), ilce: z.string().max(60).optional(),
  }),
  satirlar: z.array(taslakSatiri).max(200),
  toplam: z.object({ matrah: z.number().int(), kdv: z.number().int(), genel: z.number().int() }),
  aciklama: z.string().max(300),
  /** İnternet satışı bilgileri (509 Sıra No'lu VUK GT): faturanın "Not" alanına yazılır */
  internet: z.object({
    webAdresi: z.string().max(120), odemeSekli: z.string().max(120), odemeTarihi: z.string().max(10).optional(),
    tasiyiciUnvan: z.string().max(200).optional(), tasiyiciVkn: z.string().max(11).optional(),
    gonderimTarihi: z.string().max(10).optional(), gonderimTuru: z.enum(['gercek', 'planli']).optional(),
  }).optional(),
});
export type TaslakIcerik = z.infer<typeof TaslakIcerikSema>;
export const FaturaTaslakKaydiSema = z.object({
  /** kanal:kayit (Fatura merkezi aday anahtarı) */
  anahtar: z.string().min(3).max(160),
  duzeltme: TaslakDuzeltmeSema.default({}),
  /** Elle düzeltme izi: alan, eski → yeni, neden, kim, ne zaman (QA kuralı: kayıt silinmez, üstüne yazılmaz) */
  iz: z.array(z.object({
    tarih: z.string(), alan: z.string().max(40), eski: z.string().max(600), yeni: z.string().max(600),
    neden: z.string().max(300), kaydeden: z.string().max(60).optional(),
  })).max(300).default([]),
  /** Geçerli onay. `ozet` güncel içeriğin özetiyle aynı değilse onay geçersizdir (sipariş onaydan sonra değişmiştir). */
  onay: z.object({
    tarih: z.string(), kaydeden: z.string().max(60).optional(), ozet: z.string().length(64), surum: z.number().int().min(1),
    icerik: TaslakIcerikSema.optional(),
  }).optional(),
  /** Onay sayacı: her yeni onay bir sonraki sürümdür */
  surum: z.number().int().min(0).default(0),
  /** GİB portalına aktarım sonucu (tarayıcı eklentisinden): portalda oluşan taslağın ETTN'i ve belge numarası */
  gib: z.object({
    durum: z.enum(['gonderiliyor', 'taslak', 'belirsiz', 'mevcut', 'silindi']), ettn: z.string().max(40).optional(), belgeNo: z.string().max(20).optional(),
    tarih: z.string(), ozet: z.string().max(64), mesaj: z.string().max(400).optional(), kaydeden: z.string().max(60).optional(),
  }).optional(),
  /** Verilen ve geri alınan onayların izi */
  onayGecmisi: z.array(z.object({
    tarih: z.string(), islem: z.enum(['onaylandi', 'geri-alindi']), surum: z.number().int().min(0), ozet: z.string().max(64),
    kaydeden: z.string().max(60).optional(), neden: z.string().max(300).optional(),
  })).max(100).default([]),
});
export type FaturaTaslakKaydi = z.infer<typeof FaturaTaslakKaydiSema>;

export const HbAyarSema = z.object({
  kargoFirmasi: z.string().max(30).default(''),
  islemBedeli: k.default(0),
  hizmetBedeli: k.default(0),
  /** Hepsiburada PaymentServiceCostReflection: KDV hariç satış üzerinden %0,80 (80 bp) + %20 hizmet KDV'si (canlı mpfinance doğrulaması, 07.12.2026) */
  odemeHizmetBp: z.number().int().min(0).max(1000).default(80),
  stopajBp: z.number().int().min(0).max(1000).default(100),
});
export const HbUrunAyarSema = z.object({
  kategori: z.string().max(40),
  /** Kategori "elle" ise ya da panelde farklı oran görünüyorsa */
  oranBp: z.number().int().min(0).max(5000).optional(),
  /** Ürün desisi girilmemişse undefined kalır; sessizce 3 desi varsayılmaz (QA-01 P1-07) */
  desi: z.number().min(0).max(4500).optional(),
  maliyet: k.optional(),
  kdv: z.number().int().min(0).max(20),
  /** Komisyon oranının kaynağı: Hepsiburada API'sinden (Komisyon Bilgisi Sorgulama) ya da satıcı panelinden elle */
  oranKaynak: z.enum(['hepsiburada', 'elle']).optional(),
  oranTarih: z.string().optional(),
  /** Hepsiburada'nın bu ilan için verdiği ödeme vadesi (gün) */
  vadeGun: z.number().int().min(0).max(365).optional(),
  /**
   * Desinin dayanağı (03.12.2026): tahmini = elle/varsayım · olculen = kargoya hazır koli ölçüldü ·
   * kargo-faturasi = gerçek kargo faturasındaki desi onaylandı · kanal = pazaryerinin bildirdiği desi onaylandı.
   * Ölçülmemiş ürüne kesin desi etiketi konmaz.
   */
  desiKaynak: z.enum(['tahmini', 'olculen', 'kargo-faturasi', 'kanal']).optional(),
  /** Kargoya hazır dış paket ölçüleri (cm) ve brüt ağırlık (kg); hacimsel desi = en×boy×yükseklik/3000 */
  paketOlcu: z.object({
    en: z.number().min(0).max(500), boy: z.number().min(0).max(500), yukseklik: z.number().min(0).max(500), kg: z.number().min(0).max(2000).optional(),
  }).optional(),
  /** Standart paketleme maliyeti (koli, patpat, bant, etiket, dolgu…), KDV DAHİL kuruş. Gönderi başına tahmini tüketim. */
  paketleme: k.optional(),
  /** İsteğe bağlı malzeme dökümü (hesaplayıcının girdisi; toplam `paketleme` alanına yazılır) */
  paketDetay: z.object({
    patpatM2: z.number().min(0).max(100).default(0),
    koli: z.enum(['yok', 'kucuk', 'orta', 'buyuk', 'sehpa']).default('yok'),
    koruyucu: k.default(0),
    sarf: k.default(0),
  }).optional(),
});
export type HbKayit = z.infer<typeof hbKayit>;
export type HbPerformans = z.infer<typeof hbPerformans>;
export type HbAyar = z.infer<typeof HbAyarSema>;
export type HbUrunAyar = z.infer<typeof HbUrunAyarSema>;
export const hbKayitSema = hbKayit;
export const hbPerformansSema = hbPerformans;

/* ───────────── Ön muhasebe: tedarikçi, alış faturası, ödemeler, tahsilat, gün kapanışı ───────────── */
const uuid = z.string().uuid();
export const ALIS_DOSYA_TURLERI = ['application/pdf', 'image/jpeg', 'image/png', 'application/xml'] as const;
const alisDosya = z.object({ ad: z.string().max(160), tur: z.enum(ALIS_DOSYA_TURLERI), boyut: z.number().int().positive() });
export const TedarikciSema = z.object({
  id: uuid, ad: z.string().trim().min(1).max(160), vkn: z.string().trim().max(20).optional(),
  telefon: z.string().trim().max(30).optional(), not: z.string().max(300).optional(), olusturma: z.string(),
});
export const AlisKalemiSema = z.object({
  urunId: z.string().max(80).optional(), ad: z.string().trim().min(1).max(200),
  /** Tedarikçinin ürün kodu (XML SellersItemIdentification); aynı tedarikçinin sonraki faturasında eşleşmeyi önermek için (OPT-02) */
  kod: z.string().trim().max(100).optional(),
  adet: z.number().int().positive().max(1_000_000),
  /** KDV hariç birim fiyat (kuruş) */
  birimNet: k, kdvOrani: z.number().int().min(0).max(20), kdv: k, toplamNet: k,
});
export const AlisFaturasiSema = z.object({
  id: uuid, tedarikciId: uuid, no: z.string().trim().min(1).max(40), tarih, vade: tarih.optional(),
  /** Belgenin kanuni deftere kaydedildiği gün. Tarih bilinmiyorsa boş kalır. */
  kdvKayitTarihi: tarih.optional(),
  /** Sevk irsaliyesi / malın fiilen depoya girdiği gün (faturadan önce teslim alındıysa maliyet bu günden başlar) */
  malGirisTarihi: tarih.optional(),
  /** e-Fatura evrensel kimliği (UBL-TR XML'den) — mükerrer yüklemeyi yakalar */
  ettn: z.string().trim().max(40).optional(),
  kalemler: z.array(AlisKalemiSema).min(1).max(300),
  /** Tedarik kargosu gibi ürünlere dağıtılacak ek maliyet (KDV hariç) ve KDV'si */
  ekMaliyet: k.default(0), ekMaliyetKdv: k.default(0),
  matrah: k, kdv: k, toplam: k,
  ek: alisDosya.optional(), kaynak: z.enum(['elle', 'xml']).default('elle'),
  durum: z.enum(['taslak', 'onayli', 'iptal']).default('taslak'),
  /** Onayda ürün alış maliyetleri bu faturayla güncellendi mi (iki kez işlenmez) */
  maliyeteIslendi: z.boolean().default(false),
  /** Eski alış faturası girilirken mevcut stoğun ikinci kez artırılmasını önleyen politika ve tekillik kilidi */
  stokPolitikasi: z.enum(['dokunma', 'stoga-ekle']).default('dokunma'),
  stogaIslendi: z.boolean().default(false),
  not: z.string().max(400).optional(), olusturma: z.string(), onay: z.string().optional(),
});
export const TedarikciOdemesiSema = z.object({
  id: uuid, tedarikciId: uuid, faturaId: uuid.optional(), tarih, tutar: k.refine((x) => x > 0, 'Tutar sıfırdan büyük olmalı'),
  yontem: z.enum(['banka', 'nakit', 'kart', 'diger']), not: z.string().max(300).default(''), olusturma: z.string(),
});
/** Tedarikçi alışlarının kart ekstresinden bankaya yansıyan ödemesi. Satış veya gider kaydı oluşturmaz. */
export const KartEkstreOdemesiSema = z.object({
  id: uuid, tarih, tutar: k.positive(), referans: z.string().trim().min(1).max(120), olusturma: z.string(),
});
export const TAHSILAT_KANALLARI = { trendyol: 'Trendyol', hepsiburada: 'Hepsiburada', web: 'Web (PayTR)', diger: 'Diğer' } as const;
export const TahsilatSema = z.object({
  id: uuid, kanal: z.enum(['trendyol', 'hepsiburada', 'web', 'diger']), tarih, tutar: k.refine((x) => x > 0, 'Tutar sıfırdan büyük olmalı'),
  aciklama: z.string().max(300).default(''), referans: z.string().max(120).optional(), kaynak: z.enum(['elle', 'csv']).default('elle'), olusturma: z.string(),
});
/**
 * Hakediş ↔ banka dağıtımı (bölüm 6.5 · PE-01, 15.12.2026). Bir banka hareketi birden fazla ödeme bildirimine, bir bildirim birden
 * fazla banka hareketine bölüştürülebilir (çoktan çoğa). Kayıt SİLİNMEZ: geri alma, aynı tutarda "ters" kayıtla yapılır.
 * `bildirim` = kanal + ':' + kanalın ödeme kimliği (Trendyol ödeme emri / Hepsiburada aktarım kaydı). Satış kârını değiştirmez.
 */
export const HakedisDagitimSema = z.object({
  id: uuid, bildirim: z.string().min(3).max(160), kanal: z.enum(['trendyol', 'hepsiburada', 'web']), tahsilatId: uuid,
  tur: z.enum(['dagitim', 'ters']), tutar: k.refine((x) => x > 0, 'Tutar sıfırdan büyük olmalı'),
  /** Ters kaydın geri aldığı dağıtım */
  tersId: uuid.optional(), neden: z.string().max(300).optional(), olusturma: z.string(), kaydeden: z.string().max(60).optional(),
});
export const SONRADAN_KESINTI_TURLERI = { 'kargo-farki': 'Kargo farkı', ceza: 'Ceza', 'iade-kesintisi': 'İade kesintisi', reklam: 'Reklam', diger: 'Diğer' } as const;
/** Ödeme bildiriminden sonra kanalın ayrıca düştüğü kesinti (bankaya beklenenden az geçmesinin nedeni). Silinmez; ters kayıtla geri alınır. */
export const HakedisKesintiSema = z.object({
  id: uuid, bildirim: z.string().min(3).max(160), kanal: z.enum(['trendyol', 'hepsiburada', 'web']), tarih,
  tur: z.enum(['kargo-farki', 'ceza', 'iade-kesintisi', 'reklam', 'diger', 'ters']), tutar: k.refine((x) => x > 0, 'Tutar sıfırdan büyük olmalı'),
  aciklama: z.string().max(300).default(''), tersId: uuid.optional(), olusturma: z.string(), kaydeden: z.string().max(60).optional(),
});
export type HakedisDagitim = z.infer<typeof HakedisDagitimSema>;
export type HakedisKesinti = z.infer<typeof HakedisKesintiSema>;
export const GunKapanisiSema = z.object({
  gun: tarih, kapanis: z.string(), not: z.string().max(300).optional(),
  /** Kapanış anındaki gün sonu rakamları (kuruş); sonradan gelen kayıt bu rakamları değiştirirse gün "revize" görünür */
  ozet: z.record(z.string().max(40), ki),
});
export const OnMuhasebeAyarSema = z.object({
  /** Web sanal POS (PayTR) komisyonu: oran (baz puan, 249 = %2,49) + işlem başı sabit (kuruş, KDV hariç). Boş = girilmedi. */
  posOranBp: z.number().int().min(0).max(4000).optional(),
  /** PayTR taksit sayısına göre komisyon oranı matrisi (baz puan: "1", "2", "3", "6", "9", "12" vb.) */
  posTaksitOranlari: z.record(z.string(), z.number().int().min(0).max(4000)).default({}),
  /**
   * PayTR komisyonunun vergi durumu (03.12.2026). Sözleşme/dekontla doğrulanana kadar "dogrulanmadi": kesintinin tamamı gider
   * sayılır, KDV indirimi varsayılmaz. bsmv-dahil: oran BSMV dahil, KDV yok (tamamı gider) · kdv-dahil: oran %20 KDV dahil
   * (KDV indirilir, kâra KDV hariç yazılır) · kdv-haric: oranın üstüne %20 KDV eklenir (kesinti oran × 1,2; kâra oran kadar).
   */
  posVergi: z.enum(['dogrulanmadi', 'bsmv-dahil', 'kdv-dahil', 'kdv-haric']).default('dogrulanmadi'),
  posSabit: k.default(0),
  /** Kâr hedefi (marj, baz puan) — altına düşen ürün uyarısı */
  hedefMarjBp: z.number().int().min(0).max(9000).default(1000),
  /** Kanal bazlı varsayılan kargo firmaları (boşsa hbAyar.kargoFirmasi veya web'de aras yedeklenir; QA-01 P1-07) */
  webKargoFirmasi: z.string().max(40).optional(),
  tyKargoFirmasi: z.string().max(40).optional(),
  /** Sistem öncesi dönemden devreden başlangıç KDV'si (kuruş; QA-01 P1-10) */
  devredenKdvBaslangic: k.default(0),
  /**
   * Ambalaj malzemesi birim fiyatları, KDV DAHİL kuruş (03.12.2026 başlangıç bütçeleri; gerçek alış faturasıyla güncellenir).
   * Ürünün paketleme hesaplayıcısı bunları kullanır; tutarlar ürüne kaydedilir (fiyat değişince eski satışlar değişmez).
   */
  ambalajFiyatlari: bosIseVarsayilan(z.object({
    patpatM2: k.default(1200), kucukKoli: k.default(3000), ortaKoli: k.default(5000), buyukKoli: k.default(8000), sehpaKoli: k.default(9500),
    bant: k.default(500), etiket: k.default(300), dolgu: k.default(1000), koseKoruyucu: k.default(2000),
  })),
  /** Paketleme giderlerinin indirilebilir KDV oranı (%); kârdan KDV hariç tutar düşülür */
  paketlemeKdvOrani: z.number().int().min(0).max(20).default(20),
});

/** Taksit sayısına göre geçerli PayTR POS komisyon oranını (baz puan) çözer. */
export type PosVergi = z.infer<typeof OnMuhasebeAyarSema>['posVergi'];
/** Oranla hesaplanan POS komisyonundan müşterinin ödediğinden düşülen brüt kesinti (kdv-haric'te KDV eklenir) */
export const posBrutKesinti = (oranliTutar: number, vergi: PosVergi | undefined) => vergi === 'kdv-haric' ? oranliTutar + Math.round(oranliTutar / 5) : oranliTutar;
/** Brüt POS kesintisinin kâra yazılacak kısmı: KDV'li durumlarda KDV hariç (KDV indirilir), BSMV/doğrulanmamışta tamamı */
export const posMaliyeti = (brut: number, vergi: PosVergi | undefined) => vergi === 'kdv-dahil' || vergi === 'kdv-haric' ? Math.round((brut * 100) / 120) : brut;

export function posKomisyonOraniBul(
  ayar: Pick<z.infer<typeof OnMuhasebeAyarSema>, 'posOranBp' | 'posTaksitOranlari'> | undefined,
  taksitSayisi?: number,
): { oranBp?: number; kaynak: 'taksit-matrisi' | 'tek-cekim' | 'eksik' } {
  if (!ayar) return { kaynak: 'eksik' };
  const taksit = taksitSayisi && taksitSayisi >= 2 ? taksitSayisi : 1;
  const matrisOran = ayar.posTaksitOranlari?.[String(taksit)];
  if (matrisOran !== undefined) return { oranBp: matrisOran, kaynak: 'taksit-matrisi' };
  // Taksitli işlemde matris girilmemişse tek çekim oranı varsayılmaz (kâr şişer); eksik döner
  if (taksit === 1 && ayar.posOranBp !== undefined) return { oranBp: ayar.posOranBp, kaynak: 'tek-cekim' };
  return { kaynak: 'eksik' };
}
/** PayTR durum sorgusundan okunan gerçek kesinti (kuruş). Kartlı web satışının komisyonu tahmin yerine bununla hesaplanır. */
export const PaytrIslemSema = z.object({
  /** 0: tek çekim */
  taksit: z.number().int().min(0).max(36).default(0),
  /** Müşteriden çekilen tutar (taksitte vade farkı dahil) ve PayTR'nin kestiği tutar */
  tahsilat: k, kesinti: k,
  odemeTarihi: z.string().max(40).optional(), kart: z.string().max(40).optional(), sorgu: z.string(),
});
/** Panelden başlatılan karta para iadesi. `id` form anahtarıdır: aynı form ikinci kez gelirse PayTR'ye ikinci istek gitmez. */
export const KartIadesiSema = z.object({
  id: uuid, siparisNo: z.string().min(1).max(60), ref: z.string().max(64), referansNo: z.string().regex(/^[A-Za-z0-9]{8,64}$/),
  tutar: z.number().int().positive(), neden: z.string().max(300),
  /** bekliyor: istek gönderiliyor · belirsiz: yanıt alınamadı, PayTR'den sorgulanmadan yeni iade açılmaz */
  durum: z.enum(['bekliyor', 'tamam', 'reddedildi', 'belirsiz']), hata: z.string().max(300).optional(),
  test: z.boolean().default(false), tarih: z.string(), sonuc: z.string().optional(), yapan: z.string().max(60).optional(),
});
/** Elle tanımlanan kanal kampanyası / kuponu / özel komisyonu (satış öncesi kâr tahmini için; gerçekleşen satışa uygulanmaz). */
export const KampanyaSema = z.object({
  id: uuid, kanal: z.enum(['web', 'trendyol', 'hepsiburada']), ad: z.string().trim().min(2).max(120),
  tur: z.enum(['kampanya', 'sepet', 'kupon', 'komisyon']),
  indirimTur: z.enum(['yuzde', 'tutar', 'fiyat', 'yok']),
  /** yuzde: baz puan · tutar/fiyat: kuruş */
  deger: z.number().int().min(0).max(1_000_000_000).default(0),
  /** İndirim tavanı ve alt limit (kuruş) */
  enCok: z.number().int().positive().optional(), altLimit: z.number().int().positive().optional(),
  /** İndirimin satıcının karşıladığı payı (10000 = tamamı satıcı, 0 = tamamı platform) */
  saticiPayiBp: z.number().int().min(0).max(10_000).default(10_000),
  /** Kampanya süresince geçerli özel komisyon ve (varsa) geçerli olduğu en yüksek satış fiyatı (kuruş) */
  komisyonBp: z.number().int().min(0).max(6000).optional(), fiyatUst: z.number().int().positive().optional(),
  /** Boş: kanaldaki bütün ürünler */
  urunler: z.array(z.string().max(120)).max(500).default([]),
  bas: tarih, son: tarih.optional(), kapali: z.boolean().default(false),
  not: z.string().max(300).optional(), olusturma: z.string(),
}).refine((x) => !x.son || x.son >= x.bas, 'Bitiş başlangıçtan önce olamaz.')
  .refine((x) => x.indirimTur !== 'yuzde' || (x.deger > 0 && x.deger <= 10_000), 'İndirim yüzdesi 0 ile 100 arasında olmalı.')
  .refine((x) => !['tutar', 'fiyat'].includes(x.indirimTur) || x.deger > 0, 'İndirim tutarını girin.')
  .refine((x) => x.indirimTur !== 'yok' || x.komisyonBp !== undefined, 'İndirim yoksa özel komisyon oranı girin.');
export type Kampanya = z.infer<typeof KampanyaSema>;
export type PaytrIslem = z.infer<typeof PaytrIslemSema>;
export type KartIadesi = z.infer<typeof KartIadesiSema>;
export type Tedarikci = z.infer<typeof TedarikciSema>;
export type AlisKalemi = z.infer<typeof AlisKalemiSema>;
export type AlisFaturasi = z.infer<typeof AlisFaturasiSema>;
export type TedarikciOdemesi = z.infer<typeof TedarikciOdemesiSema>;
export type KartEkstreOdemesi = z.infer<typeof KartEkstreOdemesiSema>;
export type Tahsilat = z.infer<typeof TahsilatSema>;
export type GunKapanisi = z.infer<typeof GunKapanisiSema>;
export type OnMuhasebeAyar = z.infer<typeof OnMuhasebeAyarSema>;

/**
 * Finans kaydının veri şeması sürümü (QA02-003). Yeni alan eklenince artırılır. Veritabanı, daha düşük sürümle yazmayı reddeder
 * (migration 20261202100000): eski yayına dönülürse finans okunur ama yazılamaz, yeni alanlar silinmez.
 * 1: ön muhasebe + QA-01 alanları · 2: sürüm damgası · 3: (QA-04) alış stok kilidi, PayTR taksit matrisi, kart iadeleri, kampanyalar
 *    + (03.12 maliyet denetimi) paketleme, paket ölçüsü, Trendyol kargo faturası detayları — ikisi birlikte canlıya çıkar
 * 7: (15.12 bölüm 6.5) hakediş ↔ banka dağıtımları ve sonradan kesintiler (ters kayıtlı, silinmez)
 */
export const FINANS_SEMA_SURUMU = 7;
export const FinansSema = z.looseObject({
  semaSurumu: z.number().int().min(0).default(0),
  belgeler: z.array(belge), giderler: z.array(gider).transform((giderler) => giderler.map((g) => {
    if (g.kdv !== undefined || !g.kdvOrani) return g;
    return { ...g, kdv: g.tutar - Math.round((g.tutar * 100) / (100 + g.kdvOrani)) };
  })), trendyol: z.array(trendyol), olaylar: z.array(olay),
  hepsiburada: z.array(hbKayit).default([]),
  hbPerformans: z.array(hbPerformans).default([]),
  hbSonCekim: z.object({ tarih: z.string(), bas: z.string(), son: z.string(), kayit: z.number().int(), performans: z.number().int() }).optional(),
  hbAyar: bosIseVarsayilan(HbAyarSema),
  hbUrunler: z.record(z.string(), HbUrunAyarSema).default({}),
  faturalar: z.array(faturaKaydi).default([]),
  /** Fatura taslaklarının elle düzeltmeleri ve onayları (içerik siparişten hesaplanır) */
  faturaTaslaklari: z.array(FaturaTaslakKaydiSema).default([]),
  /** Kargo firmalarının fatura bilgileri (varsayılan listenin üstüne yazılır; bkz. lib/tasiyici.ts) */
  tasiyicilar: z.array(TasiyiciSema).default([]),
  faturaAyar: FaturaAyarSema.default({}),
  /**
   * Kargo etiketi basım izi (07.12.2026): sipariş anahtarı ("web:AL…", "trendyol-…", "hepsiburada-…") → ilk/son basım, kaç kez
   * basıldığı ve basılan barkodlar. Liste ekranlarında “etiket basıldı” işareti buradan gelir; tekrar basım serbesttir.
   */
  kargoEtiketleri: z.record(z.string().max(60), z.object({
    ilk: z.string(), son: z.string(), sayi: z.number().int().min(1),
    barkodlar: z.array(z.string().max(40)).max(10).optional(), kaydeden: z.string().max(60).optional(),
    /** PD-01 geriye uyumlu yaşam döngüsü damgaları: PDF açılması fiziksel baskı sayılmaz */
    olusturuldu: z.string().optional(),
    acildi: z.string().optional(),
    baskiDogrulandi: z.string().optional(),
    baskiDogrulayan: z.string().max(60).optional(),
    paketHazir: z.string().optional(),
  })).default({}),
  ayarlar: bosIseVarsayilan(BelgeAyarSema),
  /** Belge türü ve yıla göre son verilen sıra numarası, ör. { "ozet-2026": 12 } */
  sayaclar: z.record(z.string(), z.number().int().nonnegative()).default({}),
  /**
   * Ürün alış maliyeti geçmişi (KDV hariç kuruş). Her kayıt "bu andan itibaren geçerli" maliyettir; null = maliyet silindi.
   * Satışın kârı satış anındaki maliyetle hesaplanır: bugün maliyet değişse geçmiş satışların kârı değişmez.
   */
  maliyetGecmisi: z.record(z.string(), z.array(z.object({
    an: z.string(), maliyet: k.nullable(), oncekiMaliyet: k.nullable().optional(),
    /** elle: panelden girildi · alis: alış faturasından · duzeltme: geçmişe dönük, gerekçeli geçerlilik düzeltmesi */
    kaynak: z.enum(['elle', 'alis', 'duzeltme']).optional(), belgeId: z.string().uuid().optional(),
    /** Geçmişe dönük düzeltmenin gerekçesi (fatura no, sahibin beyanı…) ve kaydın gerçekten yazıldığı an */
    gerekce: z.string().max(300).optional(), kayitAni: z.string().optional(), kaydeden: z.string().max(60).optional(),
  }))).default({}),
  /**
   * Hepsiburada ürün komisyon oranı geçmişi (baz puan). Her kayıt "bu andan itibaren geçerli" orandır; null = oran silindi.
   * Ekstresi gelmemiş eski bir HB satışı, satış anındaki kayıtlı oranla hesaplanır; güncel oran geçmişe uygulanmaz (QA-01 P0-02).
   */
  komisyonGecmisi: z.record(z.string(), z.array(z.object({
    an: z.string(), oranBp: z.number().int().min(0).max(5000).nullable(), kaynak: z.enum(['elle', 'hepsiburada', 'kategori']).optional(),
  }))).default({}),
  giderIslemleri: z.record(z.string().uuid(), z.object({ ozet: z.string().length(64), sonuc: gider })).default({}),
  /**
   * Ürün paketleme maliyeti geçmişi (KDV dahil kuruş; null = silindi). "Bu andan itibaren geçerli" kayıtlar:
   * bugün paketleme değişse geçmiş satışın kârı değişmez.
   */
  paketlemeGecmisi: z.record(z.string(), z.array(z.object({ an: z.string(), tutar: k.nullable(), kaydeden: z.string().max(60).optional() }))).default({}),
  /**
   * Bilerek onaylanan zararına / başabaş altı / büyük düşüşlü fiyat kayıtları (OPT-01): kim, ne zaman, hangi gerekçeyle.
   * Fiyat kilidi gerekçesiz aşılamaz; kayıt silinmez (en yeni 2.000 kayıt tutulur).
   */
  fiyatOnaylari: z.array(z.object({
    an: z.string(), kanal: z.enum(['web', 'trendyol', 'hepsiburada']), urunId: z.string().max(120), ad: z.string().max(200),
    fiyat: k, onceki: k.optional(), netKar: z.number().int().optional(), basaBas: k.optional(),
    tur: z.string().max(40), gerekce: z.string().max(300), kaynak: z.string().max(80), kaydeden: z.string().max(60).optional(),
  })).default([]),
  /** Sipariş/paket bazında gerçekleşen paketleme düzeltmesi (anahtar: web sipariş no ya da pazaryeri kayıt kimliği). KDV dahil kuruş. */
  siparisPaketleme: z.record(z.string().max(120), z.object({
    tutar: k, not: z.string().max(300).optional(), an: z.string(), kaydeden: z.string().max(60).optional(),
  })).default({}),
  /**
   * Trendyol kargo faturası detayları (cargo-invoice/{seriNo}/items). Anahtar: DeductionInvoices kaydının kimliği (fatura seri no).
   * Kalem tutarı API'deki gibi (kuruş); `kdvDahil` fatura toplamıyla karşılaştırılarak belirlenir. Aynı fatura bir kez çekilir.
   */
  tyKargoFaturalari: z.record(z.string().max(120), z.object({
    cekim: z.string(), faturaToplami: z.number().int(), tarih: z.string().optional(),
    kdvDahil: z.boolean().optional(),
    kalemler: z.array(z.object({
      siparisNo: z.string().max(60), parcelId: z.string().max(40), tur: z.enum(['gonderi', 'iade', 'diger']),
      tutar: z.number().int(), desi: z.number().min(0).max(10_000).optional(),
    })).max(5000),
    hata: z.string().max(300).optional(),
  })).default({}),
  /**
   * Trendyol cari hareketlerinden kâra/hakedişe katılmayanlar (ödeme emri, komisyon mutabakat faturası, TY bütçeli indirim)
   * ve türü tanınmayanlar. Kaynak kimliğiyle saklanır; sessizce silinmez (QA-01 P0-06).
   */
  trendyolBekleyen: z.record(z.string().max(120), trendyolParca).default({}),
  tedarikciler: z.array(TedarikciSema).default([]),
  alisFaturalari: z.array(AlisFaturasiSema).default([]),
  tedarikciOdemeleri: z.array(TedarikciOdemesiSema).default([]),
  kartEkstreOdemeleri: z.array(KartEkstreOdemesiSema).default([]),
  tahsilatlar: z.array(TahsilatSema).default([]),
  hakedisDagitimlari: z.array(HakedisDagitimSema).default([]),
  hakedisKesintileri: z.array(HakedisKesintiSema).default([]),
  kapaliGunler: z.array(GunKapanisiSema).default([]),
  onMuhasebe: bosIseVarsayilan(OnMuhasebeAyarSema),
  /** Sipariş no → PayTR'nin bildirdiği gerçek kesinti */
  paytrIslemleri: z.record(z.string(), PaytrIslemSema).default({}),
  kartIadeleri: z.array(KartIadesiSema).default([]),
  kampanyalar: z.array(KampanyaSema).default([]),
});
export type Finans = z.infer<typeof FinansSema>;
/**
 * Eski sürümlerin (≤ fba1a2e) ilk maliyet değişikliğinde, belge olmadan "en baştan beri geçerli" diye yazdığı tarih.
 * Bu kayıtlar kanıt sayılmaz: satış kârına girmez, yalnız "doğrulanmamış eski maliyet" önerisi olarak gösterilir.
 */
export const ESKI_MALIYET_BASLANGICI = '2000-01-01T00:00:00.000Z';
export type MaliyetSonucu = { maliyet?: number; kaynak: 'satis-ani' | 'eksik' };

/**
 * Satış anına kadar geçerli olduğu KAYITLI son birim maliyet (KDV hariç kuruş).
 * Tarihçe yoksa güncel maliyet geçmişe uygulanmaz (QA-01 P0-01): sonuç "eksik", kâr gösterilmez.
 * Geçmiş satışın maliyeti yalnız gerekçeli geçerlilik düzeltmesiyle (kaynak "duzeltme") tamamlanır.
 */
export function maliyetBul(f: Pick<Finans, 'maliyetGecmisi'>, urunId: string | undefined, anMs: number): MaliyetSonucu {
  if (!urunId || !Number.isFinite(anMs)) return { kaynak: 'eksik' };
  let tutar: number | null | undefined;
  let etkiliAn = -Infinity;
  for (const satir of f.maliyetGecmisi[urunId] ?? []) {
    const an = Date.parse(satir.an);
    if (satir.an !== ESKI_MALIYET_BASLANGICI && an <= anMs && an >= etkiliAn) {
      etkiliAn = an;
      tutar = satir.maliyet;
    }
  }
  return tutar == null ? { kaynak: 'eksik' } : { maliyet: tutar, kaynak: 'satis-ani' };
}

export type PaketlemeSonucu = { tutar?: number; kaynak: 'satis-ani' | 'ilk-kayit' | 'eksik' };
/**
 * Ürünün satış anındaki standart paketleme maliyeti (KDV dahil kuruş). Satıştan önce kayıt yoksa ürünün ilk paketleme
 * kaydı kullanılır (paketleme o satışta da yapıldı; kaynak "ilk-kayit" olarak görünür). Hiç yoksa eksik.
 */
export function paketlemeBul(f: Pick<Finans, 'paketlemeGecmisi' | 'hbUrunler'>, urunId: string | undefined, anMs: number): PaketlemeSonucu {
  if (!urunId) return { kaynak: 'eksik' };
  const gecmis = [...(f.paketlemeGecmisi?.[urunId] ?? [])].sort((a, b) => Date.parse(a.an) - Date.parse(b.an));
  if (gecmis.length) {
    const once = gecmis.filter((x) => Date.parse(x.an) <= anMs).at(-1);
    if (once) return once.tutar == null ? { kaynak: 'eksik' } : { tutar: once.tutar, kaynak: 'satis-ani' };
    const ilk = gecmis.find((x) => x.tutar != null);
    return ilk ? { tutar: ilk.tutar!, kaynak: 'ilk-kayit' } : { kaynak: 'eksik' };
  }
  const simdiki = f.hbUrunler?.[urunId]?.paketleme;
  return simdiki === undefined ? { kaynak: 'eksik' } : { tutar: simdiki, kaynak: 'ilk-kayit' };
}

/**
 * Bir gönderinin paketleme maliyeti (KDV dahil kuruş). Aynı pakette birden çok ürün varsa ortak koli ve bant her ürüne tam
 * yazılmaz: en büyük paketlemeli birim tam, diğer her birim kendi tutarının yarısı (koruyucu sargı) sayılır; toplam, ürünlere
 * kendi tutarlarıyla orantılı dağıtılabilir. Bir ürünün paketlemesi girilmemişse `eksik` döner (0 TL kesin sayılmaz).
 */
export function gonderiPaketlemesi(birimler: { tutar?: number; adet: number }[]): { tutar: number; eksik: boolean; coklu?: boolean } {
  let eksik = false;
  const tutarlar: number[] = [];
  for (const b of birimler) {
    if (b.tutar === undefined) { eksik = true; continue; }
    for (let i = 0; i < b.adet; i++) tutarlar.push(b.tutar);
  }
  if (!tutarlar.length) return { tutar: 0, eksik: true };
  tutarlar.sort((a, b) => b - a);
  const tutar = tutarlar[0]! + tutarlar.slice(1).reduce((t, x) => t + Math.round(x / 2), 0);
  // Birden çok birimde "yarım" kuralı bir tahmindir: siparişte gerçek tutar girilene kadar işaretli kalır
  return tutarlar.length > 1 ? { tutar, eksik, coklu: true } : { tutar, eksik };
}

/**
 * Hepsiburada satışının satış anındaki kayıtlı komisyon oranı (baz puan). Kayıt yoksa undefined:
 * güncel oran eski satışa uygulanmaz; ekstre (mpfinance) gelince gerçek komisyon kullanılır.
 */
export function hbKomisyonBul(f: Pick<Finans, 'komisyonGecmisi'>, urunId: string | undefined, anMs: number): number | undefined {
  if (!urunId || !Number.isFinite(anMs)) return undefined;
  let oran: number | null | undefined;
  let etkiliAn = -Infinity;
  for (const satir of f.komisyonGecmisi[urunId] ?? []) {
    const an = Date.parse(satir.an);
    if (satir.an !== ESKI_MALIYET_BASLANGICI && an <= anMs && an >= etkiliAn) {
      etkiliAn = an;
      oran = satir.oranBp;
    }
  }
  return oran ?? undefined;
}

export type Gider = z.infer<typeof gider>;
export type Belge = z.infer<typeof belge>;
export type TrendyolSatiri = z.infer<typeof trendyol>;
export type TrendyolParcasi = z.infer<typeof trendyolParca>;
export const giderSema = gider;
export const trendyolSema = trendyol;

const trGun = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' });
export const finansGunu = (d: number | Date = Date.now()) => trGun.format(d);

/**
 * Sipariş numarasıyla Trendyol ekstre satırı ('TY-<sipariş no>') ve Hepsiburada finans kayıtları. Liste başına bir kez dizinlenir:
 * satış defteri ve sipariş merkezi her sipariş için tüm ekstreyi taradığında 10.000 kayıtta O(n²) oluyordu (QA-04 hız testi).
 * Liste uzunluğu değişirse dizin yeniden kurulur; aynı kimlikte birden çok satır varsa ilk satır döner (Array.find ile aynı).
 */
const tyDizin = new WeakMap<readonly TrendyolSatiri[], { boy: number; harita: Map<string, TrendyolSatiri> }>();
export function tyEkstreBul(f: Pick<Finans, 'trendyol'>, siparisNo: string): TrendyolSatiri | undefined {
  let d = tyDizin.get(f.trendyol);
  if (!d || d.boy !== f.trendyol.length) {
    const harita = new Map<string, TrendyolSatiri>();
    for (const x of f.trendyol) if (!harita.has(x.id)) harita.set(x.id, x);
    d = { boy: f.trendyol.length, harita };
    tyDizin.set(f.trendyol, d);
  }
  return d.harita.get('TY-' + siparisNo);
}
const hbDizin = new WeakMap<readonly Finans['hepsiburada'][number][], { boy: number; harita: Map<string, Finans['hepsiburada'][number][]> }>();
export function hbKayitlariBul(f: Pick<Finans, 'hepsiburada'>, siparisNo: string): Finans['hepsiburada'][number][] {
  let d = hbDizin.get(f.hepsiburada);
  if (!d || d.boy !== f.hepsiburada.length) {
    const harita = new Map<string, Finans['hepsiburada'][number][]>();
    for (const x of f.hepsiburada) {
      if (x.siparisNo === undefined) continue;
      const l = harita.get(x.siparisNo);
      if (l) l.push(x); else harita.set(x.siparisNo, [x]);
    }
    d = { boy: f.hepsiburada.length, harita };
    hbDizin.set(f.hepsiburada, d);
  }
  return d.harita.get(siparisNo) ?? [];
}
export function gecerliGun(s: string) {
  return ISO_GUN.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
}
/** Panelin her yerinde aynı biçim: "12.999 TL", kuruşlu ise "12.999,50 TL" */
const trTamPara = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const trKurusPara = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const finansPara = (kurus: number) => {
  const tam = Math.round(kurus) % 100 === 0;
  return (tam ? trTamPara : trKurusPara).format(kurus / 100) + ' TL';
};
export { paraOku } from './paraOku';
export function hakEdis(s: TrendyolSatiri) {
  return s.brut - s.indirim - s.iade - s.komisyon - s.hizmet - s.kargo - s.diger - (s.stopaj ?? 0);
}
/** Hepsiburada kaydının hakedişe etkisi (kuruş, işaretli). "TotalPayment" bankaya aktarım özetidir, hakedişe eklenmez. */
export const hbIsaretli = (x: HbKayit) => x.tur === 'TotalPayment' ? 0 : (x.gelir ? x.tutar : -x.tutar);
export const hbKayitGunu = (x: HbKayit) => {
  const t = x.siparisTarihi ?? x.faturaTarihi ?? x.vade ?? x.odeme;
  return t && !Number.isNaN(Date.parse(t)) ? finansGunu(Date.parse(t)) : '';
};
export function donem(q: URLSearchParams) {
  const bugun = finansGunu();
  const bas = q.get('baslangic') ?? bugun.slice(0, 7) + '-01';
  const son = q.get('bitis') ?? bugun;
  return gecerliGun(bas) && gecerliGun(son) && bas <= son ? { bas, son } : { bas: bugun.slice(0, 7) + '-01', son: bugun };
}
export function finansRaporSecimi(q: URLSearchParams, baslangic?: string) {
  const bugun = finansGunu();
  const bas = q.get('baslangic') ?? baslangic ?? bugun.slice(0, 7) + '-01';
  const son = q.get('bitis') ?? bugun;
  const kanalHam = q.get('kanal');
  const kanal = (['web', 'trendyol', 'hepsiburada'] as const).find((x) => x === kanalHam);
  const tarihHatasi = !gecerliGun(bas) || !gecerliGun(son)
    ? 'Geçerli bir başlangıç ve bitiş tarihi seçin.'
    : bas > son ? 'Başlangıç tarihi bitiş tarihinden sonra olamaz.' : undefined;
  const kanalHatasi = kanalHam && kanalHam !== 'tumu' && !kanal ? 'Geçerli bir satış kanalı seçin.' : undefined;
  return { bas, son, kanal, tarihHatasi, hatalar: [tarihHatasi, kanalHatasi].filter((x): x is string => Boolean(x)) };
}
export const aralikta = (gun: string, bas: string, son: string) => gun >= bas && gun <= son;
const gunu = (t: string) => Number.isNaN(Date.parse(t)) ? '' : finansGunu(Date.parse(t));
export function raporla(f: Finans, siparisler: Siparis[], bas: string, son: string, _pySiparisler: PazaryeriSiparisi[] = []) {
  const satislar: { siparis: Siparis; gun: string }[] = [];
  const iadeler: { siparis: Siparis; gun: string; tutar: number }[] = [];
  for (const s of siparisler) {
    if (s.paytr?.test) continue;
    const odeme = s.gecmis.find((x) => x.durum === 'odendi');
    const iptal = s.durum === 'iptal' || iadeEdildi(s);
    const odendi = s.paytr ? s.paytr.sonuc === 'odendi' : Boolean(odeme || (!iptal && s.durum !== 'odeme-bekliyor'));
    const satisGunu = gunu(odeme?.tarih ?? s.tarih);
    if (odendi && aralikta(satisGunu, bas, son)) satislar.push({ siparis: s, gun: satisGunu });
    if (iptal) {
      const iadeGunu = gunu([...s.gecmis].reverse().find((x) => x.islem === IADE_ISLEMI || x.durum === 'iptal')?.tarih ?? s.tarih);
      if (aralikta(iadeGunu, bas, son)) iadeler.push({ siparis: s, gun: iadeGunu, tutar: odendi ? 100 * s.toplam : 0 });
    }
  }
  const giderler = f.giderler.filter((x) => aralikta(x.tarih, bas, son));
  const trendyol = f.trendyol.filter((x) => aralikta(x.tarih, bas, son));
  const kargo = 100 * satislar.reduce((t, x) => t + x.siparis.kargo, 0);
  const webIndirim = 100 * satislar.reduce((t, x) => t + x.siparis.setIndirimi + x.siparis.sepetIndirimi + x.siparis.kampanyaIndirimi, 0);
  const webSatis = 100 * satislar.reduce((t, x) => t + x.siparis.toplam, 0);
  const webIade = iadeler.reduce((t, x) => t + x.tutar, 0);
  const trendyolBeklenen = trendyol.reduce((t, x) => t + hakEdis(x), 0);
  const hepsiburada = f.hepsiburada.filter((x) => aralikta(hbKayitGunu(x), bas, son));
  const hepsiburadaBeklenen = hepsiburada.reduce((t, x) => t + hbIsaretli(x), 0);
  const kategori = Object.fromEntries(Object.keys(GIDER_KATEGORILERI).map((ad) => [ad, 0])) as Record<Gider['kategori'], number>;
  giderler.forEach((x) => { kategori[x.kategori] += x.tutar; });
  const gider = giderler.reduce((t, x) => t + x.tutar, 0);
  const belge = f.belgeler.filter((x) => aralikta(gunu(x.olusturma), bas, son));

  // Kâr ve ürün maliyeti burada hesaplanmaz: tek kaynak satisDefteri + faaliyetOzeti (denetim F-01, 01.12.2026).
  // Bu fonksiyon yalnız listeler ve para akışı içindir: web tahsilatı, iadeler, gider fişleri, belgeler, hakediş kayıtları.
  return {
    satislar, iadeler, giderler, kategori, gider, belge, trendyol, webSatis, webIade, webIndirim, kargo, trendyolBeklenen,
    hepsiburada, hepsiburadaBeklenen,
  };
}
