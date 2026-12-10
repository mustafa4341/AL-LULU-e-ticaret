/**
 * Birleşik Sipariş Merkezi — Web, Trendyol ve Hepsiburada siparişlerini
 * veritabanı şemasını veya ham kanal durumlarını bozmadan tek bir operasyonel
 * görünüm modelinde (lojistik aşama + 9 bağımsız iş boyutu + tek birincil işlem + kâr/hakediş) birleştirir.
 */
import { belgeGecerli, finansGunu, finansPara, gonderiPaketlemesi, hakEdis, hbIsaretli, hbKomisyonBul, maliyetBul, paketlemeBul, posBrutKesinti, posKomisyonOraniBul, posMaliyeti, type Belge, type FaturaKaydi, type Finans, tyEkstreBul } from './finans';
import { faturaAdaylari, kdvBulucu, type FaturaAdayi, type FaturaKanali } from './faturaMerkezi';
import { hbGrubu, odendi as hbOdendi } from './hepsiburadaFinans';
import { HIZMET_KDV, KARGO_TABLO_TARIHI, kargoKodu } from './hepsiburadaTarife';
import { kargoTahmini, tyHizmetBedeli, tyKargoKalemi } from './kargoTarife';
import { KARGO_SABLONLARI, siparisKargoBaglantisi, takipBaglantisi } from './kargoTakip';
import {
  KANALLAR,
  PY_DURUM_ADLARI,
  SATIS_DURUMLARI,
  STOK_AKTIF,
  eslesmeyenVar,
  fazlaSatisVar,
  kalemIadeBekliyor,
  satisMi,
  satisTutari,
  type EnvanterAyarlari,
  type Kanal,
  type PazaryeriSiparisi,
  testKaydiMi,
} from './pazaryeri';
import { pazaryeriApiDurumu } from './pazaryeriApi';
import { paytrHataAciklamasi } from './paytrHata';
import { SIPARIS_DURUM_ADLARI, type Magaza, type Siparis } from './sema';
import { iadeEdildi, stokAyrilamadi } from './siparisAkisi';
import { TAKSIT_ACIK } from './taksit';
import { odemeEtiketi, onayliSatis } from './yonetimRapor';

export type RozetRenk = 'yesil' | 'turuncu' | 'kirmizi' | 'altin' | 'gri';
export type SiparisKanali = FaturaKanali;

/** Ortak lojistik/teslimat aşaması (fatura eksikliği lojistik aşamayı asla geriye çekmez). */
export type SiparisAsamasi =
  | 'yeni'
  | 'hazirlanacak'
  | 'hazirlaniyor'
  | 'kargoya-hazir'
  | 'kargoda'
  | 'tamamlandi'
  | 'iptal-iade';

export const ASAMA_ADLARI: Record<SiparisAsamasi, string> = {
  yeni: 'Ödeme / Onay Bekliyor',
  hazirlanacak: 'Hazırlanacak',
  hazirlaniyor: 'Hazırlanıyor',
  'kargoya-hazir': 'Kargoya Hazır',
  kargoda: 'Kargoda',
  tamamlandi: 'Tamamlandı',
  'iptal-iade': 'İptal / İade',
};

export const ASAMA_RENKLERI: Record<SiparisAsamasi, RozetRenk> = {
  yeni: 'gri',
  hazirlanacak: 'turuncu',
  hazirlaniyor: 'altin',
  'kargoya-hazir': 'altin',
  kargoda: 'yesil',
  tamamlandi: 'yesil',
  'iptal-iade': 'gri',
};

/** Siparişler sayfasındaki 6 ana sekme + ikincil durum filtreleri */
export type SiparisSekmesi =
  | 'islem'
  | 'hazirlanacak'
  | 'hazirlaniyor'
  | 'kargoya-hazir'
  | 'kargoda'
  | 'tamamlandi'
  | 'kontrol'
  | 'odeme-bekleyen'
  | 'faturasiz'
  | 'iptal'
  | 'gercek'
  | 'tumu';

/** Eski adres parametrelerini (`?durum=odendi|belgesiz|...`) bozmadan yeni sekmelere eşler */
export function siparisSekmesiCoz(ham: string | null | undefined): SiparisSekmesi {
  switch ((ham ?? '').trim()) {
    case '':
    case 'islem':
      return 'islem';
    case 'odendi':
    case 'hazirlanacak':
      return 'hazirlanacak';
    case 'hazirlaniyor':
      return 'hazirlaniyor';
    case 'kargoya-hazir':
      return 'kargoya-hazir';
    case 'kargoda':
      return 'kargoda';
    case 'teslim-edildi':
    case 'tamamlandi':
      return 'tamamlandi';
    case 'kontrol':
      return 'kontrol';
    case 'odeme-bekliyor':
    case 'odeme-bekleyen':
      return 'odeme-bekleyen';
    case 'belgesiz':
    case 'faturasiz':
      return 'faturasiz';
    case 'iptal':
      return 'iptal';
    case 'gercek':
      return 'gercek';
    case 'tumu':
      return 'tumu';
    default:
      return 'islem';
  }
}

export type FaturaBoyutu = {
  /** 3 aşamalı fatura modeli: 1. Kesilecek -> 2. Kaydedildi -> 3. İletildi */
  asama: 'gerekmez' | 'kesilecek' | 'kaydedildi' | 'iletildi';
  adimNo: 0 | 1 | 2 | 3;
  etiket: string;
  kisaEtiket: string;
  renk: RozetRenk;
  kayit?: FaturaKaydi;
  aday?: FaturaAdayi;
  dosyaEksik: boolean;
  hataMesaji?: string;
};

export type BirincilIslem = {
  kod:
    | 'urun-eslestir'
    | 'stok-coz'
    | 'iade-kontrol'
    | 'kanal-kontrol'
    | 'odeme-onayla'
    | 'paytr-kontrol'
    | 'web-hazirla'
    | 'web-kargola'
    | 'web-teslim'
    | 'ty-toplama'
    | 'hb-paketle'
    | 'etiket-ve-fatura'
    | 'etiket-yazdir'
    | 'fatura-kes'
    | 'fatura-ilet'
    | 'incele'
    | 'tamam';
  etiket: string;
  aciklama: string;
  tur: 'birincil' | 'uyari' | 'ikincil' | 'bilgi';
  sekme: 'islemler' | 'kazanc' | 'gecmis';
  odak?: 'eslestir' | 'stok' | 'iade' | 'durum' | 'kanal' | 'fatura';
};

export type SiparisKazancOzeti = {
  /** Müşterinin gerçekte ödediği sipariş tutarı (kuruş, KDV dahil) */
  musteriOdedigi: number;
  /** Satıcı indirimi / kupon / set indirimi (kuruş) */
  indirim: number;
  /** Pazaryeri komisyonu (kuruş, KDV dahil kesinti görünümü) */
  komisyon?: number;
  /** Kargo kesintisi veya tahmini kargo maliyeti (kuruş) */
  kargoKesintisi?: number;
  /** Hizmet / işlem kesintisi (kuruş) */
  hizmetKesintisi?: number;
  /** %1 e-ticaret stopajı (kuruş) */
  stopaj?: number;
  /** KDV hariç kayıtlı alış maliyeti toplamı (yalnız tüm kalemlerin maliyeti tam ise dolu) */
  urunMaliyeti?: number;
  maliyetEksik: boolean;
  eksikNeden?: string;
  /** KDV hariç tahmini/kesinleşen net kâr (maliyet veya kargo bilinmiyorsa undefined — sahte kâr üretilmez) */
  tahminiNetKar?: number;
  netMarj?: number;
  /** KDV hariç satış geliri (kargo tahsilatı dahil; kâr hesabının tabanı) */
  kdvHaricGelir?: number;
  /** Komisyon + kargo + hizmet kesintilerinin KDV hariç toplamı (bilinmiyorsa undefined) */
  kesintiKdvHaric?: number;
  /** Pazaryerinin kendi bütçesinden karşıladığı indirim (kuruş): müşteri daha az öder ama satıcının geliri düşmez */
  kanalIndirimi?: number;
  /** Satıcının karşıladığı kampanya indirimi (kuruş): müşterinin ödediği tutardan zaten düşülmüş */
  saticiIndirimi?: number;
  /** Uygulanan indirimlerin adları (kanal bildiriyorsa) */
  indirimAdlari?: string[];
  /** Sizin karşıladığınız indirim olmasaydı net kâr bu kadar yüksek olurdu (yaklaşık, KDV ve oransal komisyon düşülmüş) */
  indirimKarEtkisi?: number;
  /** Satıcıya yatması beklenen tutar (kuruş) */
  beklenenHakedis?: number;
  /** Ekstre / muhasebe servisinde kesinleşen tutar (kuruş) */
  kesinlesenHakedis?: number;
  /** Bankaya yatan − beklenen hakediş farkı (kuruş) */
  mutabakatFarki?: number;
  ilkTahminiNetKar?: number;
  karFarki?: number;
  kargoTahmini?: boolean;
  /** Web: kargo anlaşması tanımlı değil, tutar başka bir tarifeyle tahmin (03.12.2026) */
  kargoDogrulanmadi?: boolean;
  /** Kargo tutarının dayanağı: pazaryeri ekstresi, Trendyol kargo faturası detayı ya da tarife tahmini (ekranda etiket) */
  kargoKaynagi?: 'ekstre' | 'kargo-faturasi' | 'tarife';
  /** Paketleme (koli, patpat, bant…) KDV dahil ve KDV hariç (kuruş). Pazaryeri kesmez; kârdan düşer, hakedişi etkilemez. */
  paketleme?: number;
  paketlemeKdvHaric?: number;
  /** En az bir ürünün paketleme maliyeti girilmemiş: kâr kesin sayılmaz */
  paketlemeEksik?: boolean;
  /** Paketleme bu sipariş için elle düzeltildi */
  paketlemeElle?: boolean;
  /** Pakette birden çok birim var: ortak koli "en büyüğü tam, diğerleri yarım" kuralıyla TAHMİN edildi (gerçek tutar girilebilir) */
  paketlemeTahmini?: boolean;
  /** Trendyol platform hizmet bedeli ekstrede yok; sipariş başı tarifeyle tahmin edildi */
  hizmetTahmini?: boolean;
  kaynak: 'kesinlesen-ekstre' | 'tahmini-tarife' | 'web-hesabi' | 'iptal-iade' | 'test';
  not?: string;
};

/** Ekstre kaydı bulunsa da sipariş giderlerinin bir bölümü tahmini kalabilir. */
export function siparisKariKesinMi(k: SiparisKazancOzeti): boolean {
  return k.tahminiNetKar !== undefined && k.kaynak === 'kesinlesen-ekstre'
    && !k.kargoTahmini && !k.kargoDogrulanmadi && !k.hizmetTahmini && !k.paketlemeEksik && !k.paketlemeTahmini;
}

export type SiparisKalemGorunumu = {
  anahtar: string;
  ad: string;
  adet: number;
  birimKurus: number;
  toplamKurus: number;
  gorsel?: string;
  sku?: string;
  barkod?: string;
  urunId?: string;
  eslesmeyen: boolean;
  eksikStok: number;
  iadeBekliyor: boolean;
  durumAdi?: string;
};

export type SiparisAdimNoktasi = {
  kod: string;
  ad: string;
  durum: 'tamam' | 'aktif' | 'bekliyor';
  alt?: string;
};

export type SiparisMerkeziKaydi = {
  /** Benzersiz seçim anahtarı: `web:AL...` veya `trendyol-PKG...` / `hepsiburada-...` */
  anahtar: string;
  kanal: SiparisKanali;
  kanalAdi: string;
  no: string;
  paketNo?: string;
  tarih: string;
  zamanMs: number;
  musteriAdi: string;
  telefon?: string;
  eposta?: string;
  konum?: string;
  adres?: string;
  kalemOzeti: string;
  ilkGorsel?: string;
  toplamAdet: number;
  /** Kuruş cinsinden sipariş toplamı */
  tutarKurus: number;
  detayHref: string;
  paketleHref?: string;

  asama: SiparisAsamasi;
  asamaEtiketi: string;
  asamaRenk: RozetRenk;
  hamDurumAdi: string;
  adimlar: SiparisAdimNoktasi[];

  odeme: { durum: 'onayli' | 'bekliyor' | 'gecikti' | 'basarisiz' | 'test' | 'iptal'; etiket: string; renk: RozetRenk };
  stok: {
    durum: 'ayrildi' | 'eksik' | 'eslesmeyen' | 'test-izole' | 'iade-bekliyor' | 'iade-eklendi' | 'iade-satilamaz' | 'bekliyor';
    etiket: string;
    renk: RozetRenk;
    eksikAdet: number;
    eslesmeyenAdet: number;
  };
  fatura: FaturaBoyutu;
  kargo: {
    durum: 'bekliyor' | 'hazirlanacak' | 'etiket-hazir' | 'kargoda' | 'teslim' | 'gecikti' | 'iptal';
    etiket: string;
    renk: RozetRenk;
    firma?: string;
    takipNo?: string;
    takipUrl?: string;
    sonKargoTarihi?: string;
    kalanSaat?: number;
  };
  iade: {
    durum: 'yok' | 'kontrol-bekliyor' | 'stoga-eklendi' | 'satilamaz' | 'tamamlandi';
    etiket?: string;
    renk: RozetRenk;
    bekleyenKalemler: number;
  };
  entegrasyon: {
    ortam: 'web' | 'canli' | 'test' | 'kapali' | 'eksik';
    testSiparisi: boolean;
    etiket?: string;
    uyari?: string;
  };

  kazanc: SiparisKazancOzeti;
  kalemler: SiparisKalemGorunumu[];
  eksikIsler: { etiket: string; renk: RozetRenk }[];
  uyarilar: string[];
  birincilIslem: BirincilIslem;
  /** Satıcının şu an gerçekten yapması gereken bir işlem var mı? (Varsayılan "İşlem Bekleyen" sekmesini belirler) */
  islemBekliyorMu: boolean;
  /** İstisna / hata / stok / eşleşme / gecikme kontrolü gerekiyor mu? */
  kontrolGerekli: boolean;
  /** Öncelik puanı: yüksek puan "İşlem Bekleyen" listesinde daha üstte görünür */
  oncelikPuani: number;
  aramaMetni: string;

  web?: Siparis;
  py?: PazaryeriSiparisi;
  belgeler: Belge[];
};

export type SiparisMerkeziGirdisi = {
  webSiparisleri: Siparis[];
  pazaryeriSiparisleri: PazaryeriSiparisi[];
  magaza: Magaza;
  finans?: Finans;
  envanter?: EnvanterAyarlari;
  simdi?: number;
  kanalDurumuBul?: (kanal: Kanal) => ReturnType<typeof pazaryeriApiDurumu>;
};

const SAAT_MS = 3_600_000;
const GUN_MS = 86_400_000;

function faturaBoyutuOlustur(
  faturaGerekli: boolean,
  kesilen: FaturaKaydi | undefined,
  aday: FaturaAdayi | undefined,
): FaturaBoyutu {
  if (!faturaGerekli && !kesilen) {
    return {
      asama: 'gerekmez',
      adimNo: 0,
      etiket: 'Fatura gerekmez',
      kisaEtiket: 'Gerekmez',
      renk: 'gri',
      dosyaEksik: false,
    };
  }
  if (!kesilen) {
    return {
      asama: 'kesilecek',
      adimNo: 1,
      etiket: '1/3 · Fatura kesilecek',
      kisaEtiket: 'Fatura kesilecek',
      renk: 'turuncu',
      aday,
      dosyaEksik: true,
    };
  }
  if (aday?.iade?.belgeGerekli) {
    return {
      asama: kesilen.iletim.durum === 'gonderildi' || kesilen.iletim.durum === 'elle' ? 'iletildi' : 'kaydedildi',
      adimNo: kesilen.iletim.durum === 'gonderildi' || kesilen.iletim.durum === 'elle' ? 3 : 2,
      etiket: `İade/iptal belgesi gerekli (${kesilen.no})`,
      kisaEtiket: 'İade belgesi gerekli',
      renk: 'kirmizi',
      kayit: kesilen,
      aday,
      dosyaEksik: !kesilen.ek,
      hataMesaji: aday.iade.aciklama,
    };
  }
  const iletim = kesilen.iletim.durum;
  if (iletim === 'gonderildi' || iletim === 'elle') {
    return {
      asama: 'iletildi',
      adimNo: 3,
      etiket: iletim === 'elle' ? `3/3 · Elle iletildi (${kesilen.no})` : `3/3 · İletildi (${kesilen.no})`,
      kisaEtiket: 'Fatura tamam',
      renk: 'yesil',
      kayit: kesilen,
      aday,
      dosyaEksik: !kesilen.ek,
    };
  }
  const hatali = iletim === 'hata';
  return {
    asama: 'kaydedildi',
    adimNo: 2,
    etiket: hatali ? `2/3 · İletim hatası (${kesilen.no})` : `2/3 · Kaydedildi — İletilecek (${kesilen.no})`,
    kisaEtiket: hatali ? 'Fatura iletim hatası' : 'Fatura iletilecek',
    renk: hatali ? 'kirmizi' : 'turuncu',
    kayit: kesilen,
    aday,
    dosyaEksik: !kesilen.ek,
    hataMesaji: hatali ? (kesilen.iletim.mesaj || 'Fatura iletilemedi; tekrar deneyin.') : undefined,
  };
}

function ilerlemeAdimlariOlustur(asama: SiparisAsamasi): SiparisAdimNoktasi[] {
  const sira: { kod: SiparisAsamasi; ad: string }[] = [
    { kod: 'yeni', ad: 'Alındı' },
    { kod: 'hazirlanacak', ad: 'Hazırlanacak' },
    { kod: 'hazirlaniyor', ad: 'Hazırlanıyor' },
    { kod: 'kargoya-hazir', ad: 'Kargoya Hazır' },
    { kod: 'kargoda', ad: 'Kargoda' },
    { kod: 'tamamlandi', ad: 'Tamamlandı' },
  ];
  if (asama === 'iptal-iade') {
    return sira.map((x, i) => ({
      kod: x.kod,
      ad: x.ad,
      durum: i === 0 ? 'tamam' : 'bekliyor',
      alt: i === 0 ? 'İptal / iade' : undefined,
    }));
  }
  const aktifIdx = sira.findIndex((x) => x.kod === asama);
  return sira.map((x, i) => ({
    kod: x.kod,
    ad: x.ad,
    durum: asama === 'tamamlandi' || i < aktifIdx ? 'tamam' : i === aktifIdx ? 'aktif' : 'bekliyor',
  }));
}

function kurusPaylastir(toplam: number, agirliklar: number[]): number[] {
  if (!agirliklar.length) return [];
  const t = agirliklar.reduce((a, b) => a + Math.max(0, b), 0);
  const w = t > 0 ? agirliklar.map((x) => Math.max(0, x) / t) : agirliklar.map(() => 1 / agirliklar.length);
  const mutlak = Math.abs(toplam);
  const ham = w.map((x) => x * mutlak);
  const taban = ham.map(Math.floor);
  let kalan = mutlak - taban.reduce((a, b) => a + b, 0);
  const sira = ham.map((x, i) => [x - taban[i]!, i] as const).sort((a, b) => b[0] - a[0]);
  for (let j = 0; kalan > 0; j = (j + 1) % sira.length, kalan--) taban[sira[j]![1]]!++;
  return toplam < 0 ? taban.map((x) => -x) : taban;
}

/** KDV dahil toplam satıcı gelirini, kalemlerin kendi KDV oranlarına (%0/%1/%10/%20) göre gruplayarak KDV hariç gelire çevirir. */
export function kalemlerdenKdvHaricGelir(
  toplamBrutKurus: number,
  kalemler: { agirlik: number; kdvOrani: number }[],
): number {
  if (!kalemler.length || toplamBrutKurus === 0) return 0;
  const paylar = kurusPaylastir(toplamBrutKurus, kalemler.map((k) => k.agirlik));
  const oranGruplari = new Map<number, number>();
  kalemler.forEach((k, i) => {
    oranGruplari.set(k.kdvOrani, (oranGruplari.get(k.kdvOrani) ?? 0) + paylar[i]!);
  });
  let haric = 0;
  for (const [kdv, grupDahil] of oranGruplari) {
    haric += Math.round((grupDahil * 100) / (100 + kdv));
  }
  return haric;
}

const siparisKargoKodu = kargoKodu;

/**
 * Trendyol kargo faturası detayındaki bu siparişin gönderi bedeli (cargo-invoice items). Yoksa undefined.
 * Kalem tutarının KDV durumu faturada belirlenir (kdvDahil); belirlenemediyse KDV dahil kabul edilir (hakedişten düşen tutar).
 */
export const tyKargoGercegi = (f: Pick<Finans, 'tyKargoFaturalari'>, siparisNo: string) => tyKargoKalemi(f, siparisNo, 'gonderi');

/**
 * Merkezi kâr formülünün son adımı (03.12.2026): paketleme maliyeti ve (Trendyol'da) platform hizmet bedeli tahmini.
 * Ürün satış kârı = KDV hariç gelir − ürün maliyeti − komisyon − kargo − paketleme − siparişe bağlı hizmet bedeli.
 * Paketleme pazaryeri kesintisi değildir: hakedişi değiştirmez. İptal/iade ve test siparişine dokunulmaz.
 */
function dogrudanGiderleriEkle(
  kz: SiparisKazancOzeti, finans: Finans | undefined, birimler: { urunId?: string; adet: number }[], anMs: number, anahtar: string,
  trendyolHizmet?: { gun: string },
): SiparisKazancOzeti {
  if (!finans || kz.kaynak === 'test' || kz.kaynak === 'iptal-iade') return kz;
  let sonuc: SiparisKazancOzeti = { ...kz };
  const dus = (net: number) => {
    if (sonuc.kesintiKdvHaric !== undefined) sonuc.kesintiKdvHaric += net;
    if (sonuc.tahminiNetKar !== undefined) sonuc.tahminiNetKar -= net;
    if (sonuc.ilkTahminiNetKar !== undefined) sonuc.ilkTahminiNetKar -= net;
  };
  // Trendyol platform hizmet bedeli: ekstrede siparişe bağlı hizmet kesintisi yoksa sipariş başı tarife (KDV %20) tahmini
  if (trendyolHizmet && !(sonuc.hizmetKesintisi && sonuc.hizmetKesintisi > 0)) {
    const net = tyHizmetBedeli(trendyolHizmet.gun);
    if (net > 0) {
      const dahil = net + Math.round((net * HIZMET_KDV) / 100);
      dus(net);
      sonuc.hizmetKesintisi = dahil;
      // Ekstre kesinleştiyse hakediş ekstrenin söylediğidir (hizmet bedeli ayrı faturayla toplu düşülür); değilse tahmine eklenir
      if (sonuc.beklenenHakedis !== undefined && sonuc.kesinlesenHakedis === undefined) sonuc.beklenenHakedis -= dahil;
      sonuc.hizmetTahmini = true;
    }
  }
  const elle = finans.siparisPaketleme?.[anahtar];
  const hesap = elle
    ? { tutar: elle.tutar, eksik: false }
    : gonderiPaketlemesi(birimler.filter((b) => b.adet > 0).map((b) => ({ tutar: paketlemeBul(finans, b.urunId, anMs).tutar, adet: b.adet })));
  const kdv = finans.onMuhasebe.paketlemeKdvOrani ?? 20;
  const net = Math.round((hesap.tutar * 100) / (100 + kdv));
  dus(net);
  sonuc = {
    ...sonuc,
    paketleme: hesap.tutar,
    paketlemeKdvHaric: net,
    ...(hesap.eksik ? { paketlemeEksik: true } : {}),
    ...(elle ? { paketlemeElle: true } : {}),
    ...(!elle && 'coklu' in hesap && hesap.coklu ? { paketlemeTahmini: true } : {}),
  };
  if (sonuc.tahminiNetKar !== undefined && sonuc.kdvHaricGelir) sonuc.netMarj = sonuc.tahminiNetKar / sonuc.kdvHaricGelir;
  if (sonuc.karFarki !== undefined && sonuc.tahminiNetKar !== undefined && sonuc.ilkTahminiNetKar !== undefined) sonuc.karFarki = sonuc.tahminiNetKar - sonuc.ilkTahminiNetKar;
  const notlar = [
    sonuc.not,
    hesap.eksik ? 'Bir üründe paketleme maliyeti girilmemiş; kâr kesin değil.' : undefined,
    !elle && 'coklu' in hesap && hesap.coklu ? 'Çok ürünlü pakette paketleme tahmini (ortak koli); gerçek tutarı siparişten girebilirsiniz.' : undefined,
    sonuc.hizmetTahmini ? 'Trendyol hizmet bedeli sipariş başı tarifeyle tahmini.' : undefined,
  ].filter(Boolean);
  sonuc.not = notlar.length ? notlar.join(' ') : undefined;
  return sonuc;
}

/**
 * Kartlı web satışında PayTR'nin kestiği tutar (kuruş): önce PayTR'den okunan gerçek kesinti, yoksa girilen oran. Taksit açıkken
 * taksit sayısı bilinmeden oran varsayılmaz. Havalede 0. Vade farkını müşteri ödediyse satıcının gerçek kaybı sayılır.
 */
export function webPosKesintisi(s: Pick<Siparis, 'no' | 'toplam' | 'paytr'>, finans: Pick<Finans, 'onMuhasebe' | 'paytrIslemleri'> | undefined): {
  tutar?: number; kaynak: 'paytr' | 'taksit-matrisi' | 'tek-cekim' | 'havale' | 'eksik'; taksit?: number;
} {
  if (s.paytr?.sonuc !== 'odendi') return { tutar: 0, kaynak: 'havale' };
  const odenen = Math.round(s.toplam * 100);
  const p = finans?.paytrIslemleri[s.no];
  if (p) return { tutar: Math.max(0, odenen - (p.tahsilat - p.kesinti)), kaynak: 'paytr', taksit: p.taksit };
  if (TAKSIT_ACIK) return { kaynak: 'eksik' };
  const o = posKomisyonOraniBul(finans?.onMuhasebe, 1);
  return o.oranBp === undefined ? { kaynak: 'eksik' } : {
    tutar: posBrutKesinti(Math.round(odenen * o.oranBp / 10_000) + (finans?.onMuhasebe.posSabit ?? 0), finans?.onMuhasebe.posVergi),
    kaynak: o.kaynak, taksit: 0,
  };
}

export function webKazancHesapla(
  s: Siparis, finans: Finans | undefined, kdvBul: (urunId?: string) => number, kargoFirmasi: string, testMi: boolean,
): SiparisKazancOzeti {
  const kz = webKazancHam(s, finans, kdvBul, kargoFirmasi, testMi);
  const satisAni = Date.parse(s.gecmis.find((x) => x.durum === 'odendi')?.tarih ?? s.tarih);
  const birimler = s.kalemler.flatMap((k) => k.tip === 'set' && k.parcalar.length
    ? k.parcalar.map((p) => ({ urunId: p.urunId, adet: p.adet * k.adet }))
    : [{ urunId: k.tip === 'urun' ? k.id : k.parcalar[0]?.urunId, adet: k.adet }]);
  return dogrudanGiderleriEkle(kz, finans, birimler, satisAni, s.no);
}

export function pazaryeriKazancHesapla(
  s: PazaryeriSiparisi, magaza: Magaza, finans: Finans | undefined, envanter: EnvanterAyarlari | undefined,
  kdvBul: (urunId?: string) => number, testMi: boolean, tumPazaryeriSiparisleri?: PazaryeriSiparisi[],
): SiparisKazancOzeti {
  const kz = pazaryeriKazancHam(s, magaza, finans, envanter, kdvBul, testMi, tumPazaryeriSiparisleri);
  const satisAni = Date.parse(s.tarih) || Date.now();
  const birimler = s.kalemler.filter((k) => SATIS_DURUMLARI.has(k.durum)).map((k) => ({ urunId: k.urunId, adet: k.adet }));
  return dogrudanGiderleriEkle(kz, finans, birimler, satisAni, s.id, s.kanal === 'trendyol' ? { gun: finansGunu(satisAni) } : undefined);
}

function webKazancHam(
  s: Siparis,
  finans: Finans | undefined,
  kdvBul: (urunId?: string) => number,
  kargoFirmasi: string,
  testMi: boolean,
): SiparisKazancOzeti {
  const musteriOdedigi = Math.round(s.toplam * 100);
  const indirim = Math.round((s.kampanyaIndirimi + s.setIndirimi + s.sepetIndirimi) * 100);
  if (testMi) {
    return { musteriOdedigi, indirim, maliyetEksik: false, kaynak: 'test', not: 'Test siparişi ciroya ve kâra katılmaz.' };
  }
  if (s.durum === 'iptal' || iadeEdildi(s)) {
    return { musteriOdedigi, indirim, maliyetEksik: false, kaynak: 'iptal-iade', not: 'İptal / iade edilen sipariş.' };
  }
  let urunMaliyeti = 0;
  let maliyetEksik = !finans;
  let siteMaliyetiTarihBekliyor = false;
  let desiEksik = false;
  let toplamDesi = 0;
  let agirlikliHaricSatis = 0;
  // Kâr, satış (ödeme) anındaki alış maliyetiyle hesaplanır; sonradan değişen maliyet geçmişi bozmaz
  const satisAni = Date.parse(s.gecmis.find((x) => x.durum === 'odendi')?.tarih ?? s.tarih);
  if (finans) {
    for (const k of s.kalemler) {
      const kalemKurus = Math.round(k.toplam * 100);
      if (k.tip === 'set' && k.parcalar.length > 0) {
        agirlikliHaricSatis += kalemlerdenKdvHaricGelir(
          kalemKurus,
          k.parcalar.map((p) => ({
            agirlik: (maliyetBul(finans, p.urunId, satisAni).maliyet ?? 1) * p.adet,
            kdvOrani: kdvBul(p.urunId),
          })),
        );
        for (const p of k.parcalar) {
          const hb = finans.hbUrunler[p.urunId];
          const m = maliyetBul(finans, p.urunId, satisAni).maliyet;
          if (m === undefined) {
            maliyetEksik = true;
            if (hb?.maliyet !== undefined) siteMaliyetiTarihBekliyor = true;
          } else urunMaliyeti += m * p.adet * k.adet;
          if (hb?.desi === undefined) desiEksik = true;
          else toplamDesi += hb.desi * p.adet * k.adet;
        }
      } else {
        const urunId = k.tip === 'urun' ? k.id : k.parcalar[0]?.urunId;
        const kdv = kdvBul(urunId);
        agirlikliHaricSatis += Math.round((kalemKurus * 100) / (100 + kdv));
        const hb = urunId ? finans.hbUrunler[urunId] : undefined;
        const m = maliyetBul(finans, urunId, satisAni).maliyet;
        if (m === undefined) {
          maliyetEksik = true;
          if (hb?.maliyet !== undefined) siteMaliyetiTarihBekliyor = true;
        } else urunMaliyeti += m * k.adet;
        if (hb?.desi === undefined) desiEksik = true;
        else toplamDesi += hb.desi * k.adet;
      }
    }
  }
  if (s.kargo > 0) agirlikliHaricSatis += Math.round((s.kargo * 100 * 100) / 120);
  // Kanal ve sipariş bazlı kargo firması + tarife geçerlilik tarihi; desi eksikse sessizce 3 desi varsayılmaz (QA-01 P1-07)
  const webFirma = siparisKargoKodu(s.kargoFirma) ?? (finans?.onMuhasebe.webKargoFirmasi || kargoFirmasi || 'aras');
  const satisGunu = Number.isFinite(satisAni) ? finansGunu(satisAni) : undefined;
  // Web için kargo anlaşması yok: tahmin yapılır ama "doğrulanmadı" işaretlenir (sıfır kargo varsayılmaz)
  const webTahmin = kargoTahmini({ kanal: 'web', firma: webFirma, desi: desiEksik ? undefined : Math.max(1, toplamDesi), gun: satisGunu });
  const kargoMaliyeti = webTahmin.net;
  // PayTR kesintisi (QA-04): gerçek kesinti okunduysa o, yoksa taksit/oran matrisi; bilinmiyorsa undefined (kâr eksik)
  const posKomisyonu = webPosKesintisi(s, finans).tutar;
  // Kâra yazılan POS maliyeti: KDV'si indirilebiliyorsa KDV hariç; vergi durumu doğrulanmadıysa kesintinin tamamı
  const posVergi = finans?.onMuhasebe.posVergi;
  const posNet = posKomisyonu === undefined ? undefined : posMaliyeti(posKomisyonu, posVergi);
  const kesintiKdvHaric = kargoMaliyeti === undefined || posNet === undefined
    ? undefined
    : kargoMaliyeti + posNet;
  const tamEksik = maliyetEksik || kesintiKdvHaric === undefined;
  const tahminiNetKar = !tamEksik
    ? agirlikliHaricSatis - kesintiKdvHaric! - urunMaliyeti
    : undefined;
  const kargoEksikNeden = desiEksik
    ? 'Ürün desisi girilmemiş'
    : satisGunu && satisGunu < KARGO_TABLO_TARIHI
      ? `Satış gününde (${KARGO_TABLO_TARIHI} öncesi) geçerli kargo tarifesi kayıtlı değil`
      : 'Kargo tarifesi bulunamadı';
  return {
    musteriOdedigi,
    indirim,
    komisyon: posKomisyonu,
    kargoKesintisi: kargoMaliyeti !== undefined ? Math.round(kargoMaliyeti * 1.2) : undefined,
    urunMaliyeti: maliyetEksik ? undefined : urunMaliyeti,
    maliyetEksik: tamEksik,
    eksikNeden: maliyetEksik
      ? (siteMaliyetiTarihBekliyor ? 'Güncel maliyet kayıtlı; satış tarihi için doğrulama gerekiyor' : 'Satış tarihindeki alış maliyeti eksik')
      : kargoMaliyeti === undefined ? kargoEksikNeden : posKomisyonu === undefined ? 'PayTR komisyonu bilinmiyor' : undefined,
    tahminiNetKar,
    netMarj: tahminiNetKar !== undefined && agirlikliHaricSatis > 0 ? tahminiNetKar / agirlikliHaricSatis : undefined,
    kdvHaricGelir: agirlikliHaricSatis,
    kesintiKdvHaric,
    beklenenHakedis: posKomisyonu === undefined ? undefined : musteriOdedigi - posKomisyonu,
    kaynak: 'web-hesabi',
    ...(kargoMaliyeti !== undefined ? { kargoDogrulanmadi: true } : {}),
    // Set ve sepette indirimi sitenin kendi indirimidir (satıcı karşılar); üstü çizili kampanya farkı indirim sayılmaz
    ...(s.setIndirimi + s.sepetIndirimi > 0 ? {
      indirimAdlari: [s.setIndirimi > 0 && 'Set indirimi', s.sepetIndirimi > 0 && 'Sepette indirim'].filter((x): x is string => !!x),
      ...(musteriOdedigi > 0 ? { indirimKarEtkisi: Math.round((s.setIndirimi + s.sepetIndirimi) * 100 * agirlikliHaricSatis / musteriOdedigi) } : {}),
    } : {}),
    not: [
      posKomisyonu === undefined ? 'PayTR komisyon oranı girilmedi ve kesinti PayTR’den okunmadı; kâr ve hakediş eksik.' : undefined,
      kargoMaliyeti !== undefined ? `Kargo maliyeti doğrulanmadı (web kargo anlaşması yok; ${webTahmin.firmaAdi} tarifesiyle tahmin).` : undefined,
      posKomisyonu && (!posVergi || posVergi === 'dogrulanmadi') ? 'PayTR komisyonunun vergi durumu doğrulanmadı; kesintinin tamamı gider sayıldı.' : undefined,
    ].filter(Boolean).join(' ') || undefined,
  };
}

/**
 * Aynı kanal + sipariş numaralı paketler (bölünmüş sipariş). Liste başına bir kez dizinlenir: her siparişte bütün listeyi taramak
 * 10.000 siparişte O(n²) idi (QA-04 hız testi). Liste uzunluğu değişirse dizin yeniden kurulur; sıra listedeki sırayla aynıdır.
 */
const kardesDizini = new WeakMap<readonly PazaryeriSiparisi[], { boy: number; harita: Map<string, PazaryeriSiparisi[]> }>();
function ayniSiparisPaketleri(liste: readonly PazaryeriSiparisi[], kanal: string, siparisNo: string): PazaryeriSiparisi[] {
  let d = kardesDizini.get(liste);
  if (!d || d.boy !== liste.length) {
    const harita = new Map<string, PazaryeriSiparisi[]>();
    for (const x of liste) {
      const k = x.kanal + ':' + x.siparisNo;
      const l = harita.get(k);
      if (l) l.push(x); else harita.set(k, [x]);
    }
    d = { boy: liste.length, harita };
    kardesDizini.set(liste, d);
  }
  return d.harita.get(kanal + ':' + siparisNo) ?? [];
}

function pazaryeriKazancHam(
  s: PazaryeriSiparisi,
  magaza: Magaza,
  finans: Finans | undefined,
  envanter: EnvanterAyarlari | undefined,
  kdvBul: (urunId?: string) => number,
  testMi: boolean,
  tumPazaryeriSiparisleri?: PazaryeriSiparisi[],
): SiparisKazancOzeti {
  const musteriOdedigi = satisMi(s) ? satisTutari(s) : s.toplam;
  if (testMi) {
    return { musteriOdedigi, indirim: 0, maliyetEksik: false, kaynak: 'test', not: 'SIT / test siparişi canlı ciroya ve kâra katılmaz.' };
  }
  if (!satisMi(s)) {
    return { musteriOdedigi: s.toplam, indirim: 0, maliyetEksik: false, kaynak: 'iptal-iade', not: 'İptal, iade veya henüz onaylanmamış sipariş.' };
  }
  const aktifKalemler = s.kalemler.filter((k) => SATIS_DURUMLARI.has(k.durum));
  // Kanalın kendi bütçesinden yaptığı indirim (Trendyol kuponu, HB indirimi gibi) satıcının gelirini düşürmez:
  // komisyon ve kâr, müşterinin ödediği + kanal indirimi üzerinden hesaplanır.
  const kanalIndirimi = aktifKalemler.reduce((t, k) => t + (k.kanalIndirimi ?? 0), 0);
  const saticiIndirimi = aktifKalemler.reduce((t, k) => t + (k.saticiIndirimi ?? 0), 0);
  const saticiGeliri = musteriOdedigi + kanalIndirimi;
  // İndirim olmasaydı: KDV hariç gelir artar, oransal komisyon da artar (Trendyol komisyonu KDV dahil, HB'de +KDV)
  const indirimKarEtkisi = saticiIndirimi > 0 ? aktifKalemler.reduce((t, k) => {
    const sk = k.saticiIndirimi ?? 0;
    if (!sk) return t;
    const kdv = k.kdvOrani ?? kdvBul(k.urunId);
    const komNet = k.komisyonBp === undefined ? 0 : (sk * k.komisyonBp) / 10_000 / (s.kanal === 'trendyol' ? 1 + HIZMET_KDV / 100 : 1);
    return t + Math.round((sk * 100) / (100 + kdv) - komNet);
  }, 0) : undefined;
  const indirimAdlari = s.indirimler?.map((x) => x.ad);
  const indirimNotu = kanalIndirimi > 0
    ? `Müşteri ${KANALLAR[s.kanal]} indirimiyle ödedi; ${finansPara(kanalIndirimi)} indirimi ${KANALLAR[s.kanal]} karşılar, kâr indirimsiz tutar üzerinden hesaplandı.`
    : undefined;
  const satisAni = Date.parse(s.tarih) || Date.now();
  const satisGunu = finansGunu(satisAni);
  let urunMaliyeti = 0;
  let maliyetEksik = !finans || !aktifKalemler.length;
  let desiEksik = false;
  let eksikNeden: string | undefined;
  let toplamDesi = 0;

  const kalemKdvBul = (k: (typeof aktifKalemler)[number]) => k.kdvOrani ?? kdvBul(k.urunId);
  const kalemAgirliklari = aktifKalemler.map((k) => ({
    agirlik: k.tutar + (k.kanalIndirimi ?? 0),
    kdvOrani: kalemKdvBul(k),
  }));
  const satisKdvHaric = kalemlerdenKdvHaricGelir(saticiGeliri, kalemAgirliklari);

  for (const k of aktifKalemler) {
    if (!k.urunId) {
      maliyetEksik = true;
      eksikNeden = 'Ürün katalogla eşleşmemiş';
      continue;
    }
    const hb = finans?.hbUrunler[k.urunId];
    const m = finans ? maliyetBul(finans, k.urunId, satisAni).maliyet : undefined;
    if (m === undefined) {
      maliyetEksik = true;
      eksikNeden ??= hb?.maliyet !== undefined
        ? 'Güncel maliyet kayıtlı; satış tarihi için doğrulama gerekiyor'
        : 'Satış tarihindeki alış maliyeti eksik';
    } else {
      urunMaliyeti += m * k.adet;
    }
    // Desi bilinmiyorsa sessizce 3 desi varsayılmaz (QA-01 P1-07); kargo faturası gelmemişse tahmin eksik gösterilir
    const birimDesi = k.desi ?? hb?.desi ?? envanter?.kanallar.trendyol.ilanlar[k.urunId]?.desi;
    if (birimDesi === undefined) desiEksik = true;
    else toplamDesi += birimDesi * k.adet;
  }

  // Aynı siparisNo birden fazla pakete bölündüyse (ör. Trendyol çoklu paket), sipariş geneli ekstre paketlere kuruşu kuruşuna dağıtılır (çift sayılmaz)
  const kardesPaketler = (() => {
    if (!tumPazaryeriSiparisleri) return undefined;
    const grup = ayniSiparisPaketleri(tumPazaryeriSiparisleri, s.kanal, s.siparisNo).filter((x) => x.kanal === s.kanal && x.siparisNo === s.siparisNo && !x.stokDisi && satisMi(x));
    if (grup.length <= 1) return undefined;
    const idx = grup.findIndex((x) => x.id === s.id);
    if (idx < 0) return undefined;
    const agirliklar = grup.map((x) =>
      x.kalemler.filter((k) => SATIS_DURUMLARI.has(k.durum)).reduce((t, k) => t + k.tutar + (k.kanalIndirimi ?? 0), 0) || 1,
    );
    return { idx, agirliklar };
  })();
  const paketPayi = (toplam: number) => kardesPaketler ? kurusPaylastir(toplam, kardesPaketler.agirliklar)[kardesPaketler.idx]! : toplam;
  const kargoEksikAciklama = (firmaSecili = true) => !firmaSecili
    ? 'Hepsiburada kargo firması seçilmedi'
    : desiEksik
      ? 'Ürün desisi girilmemiş (kargo faturası gelince kesinleşir)'
      : satisGunu < KARGO_TABLO_TARIHI
        ? `Satış gününde (${KARGO_TABLO_TARIHI} öncesi) geçerli kargo tarifesi kayıtlı değil`
        : 'Kargo tarifesi bulunamadı';

  // 1) Trendyol: önce satış anı tarife tahminini hazırla (ilk tahmin kaydı + ekstresiz siparişler için)
  if (s.kanal === 'trendyol' && finans) {
    // Trendyol'un kendi anlaşmalı tarifesi (HB belgesi değil); barem için sipariş tutarı verilir (03.12.2026 maliyet denetimi)
    const tyTahmin = kargoTahmini({
      kanal: 'trendyol', firma: s.kargoFirma || finans.onMuhasebe.tyKargoFirmasi || 'dhl',
      desi: desiEksik ? undefined : Math.max(1, toplamDesi), gun: satisGunu, tutar: saticiGeliri,
    });
    // Trendyol kargo faturası detayı (gerçek desi ve tutar) varsa tahminin yerine o kullanılır
    const tyGercekKargo = tyKargoGercegi(finans, s.siparisNo);
    const tahminiKargoNet = tyGercekKargo ? paketPayi(tyGercekKargo.net) : tyTahmin.net;
    let tyTahminiKomisyonDahil: number | undefined = 0;
    for (const k of aktifKalemler) {
      if (k.komisyonTutari !== undefined) {
        tyTahminiKomisyonDahil += k.komisyonTutari;
        continue;
      }
      const bp = k.komisyonBp;
      if (bp === undefined) { tyTahminiKomisyonDahil = undefined; break; }
      tyTahminiKomisyonDahil += Math.round(((k.tutar + (k.kanalIndirimi ?? 0)) * bp) / 10_000);
    }
    const ilkTahminiNetKar = !maliyetEksik && tahminiKargoNet !== undefined && tyTahminiKomisyonDahil !== undefined
      ? satisKdvHaric - (Math.round((tyTahminiKomisyonDahil * 100) / (100 + HIZMET_KDV)) + tahminiKargoNet) - urunMaliyeti
      : undefined;

    const ekstre = tyEkstreBul(finans, s.siparisNo);
    if (ekstre) {
      const komisyon = paketPayi(ekstre.komisyon);
      const ekstreKargo = paketPayi(ekstre.kargo);
      const hizmet = paketPayi(ekstre.hizmet + ekstre.diger);
      // 06.12.2026: Trendyol %1 e-ticaret stopajını ekstreye sonradan yazıyor; o güne kadar (stopaj alanı yok) KDV hariç net satışın
      // %1'i tahmin olarak hakedişten düşülür (ekstresi gelmemiş siparişle aynı kural). Ekstrede varsa o tutar kullanılır.
      const stopajTahmini = ekstre.stopaj == null ? Math.round((kalemlerdenKdvHaricGelir(paketPayi(ekstre.brut) - paketPayi(ekstre.indirim) - paketPayi(ekstre.iade), kalemAgirliklari) * 100) / 10_000) : 0;
      const stopaj = ekstre.stopaj == null ? stopajTahmini : paketPayi(ekstre.stopaj);
      const indirim = paketPayi(ekstre.indirim);
      const iade = paketPayi(ekstre.iade);
      const brut = paketPayi(ekstre.brut);
      // API'den gelen parçalı ekstrede yalnızca Sale gelip henüz DeliveryFee gelmediyse kargo 0 sayılmaz; desi tarifesiyle tahmin edilir
      const parcaliEkstre = Boolean(ekstre.parcalar && Object.keys(ekstre.parcalar).length > 0);
      // Parçasız (elle yüklenen) ekstrede kargo 0 ise "kargo yok" değil "kargo bu satırda değil" demektir: kargo faturası/tarife kullanılır
      const ekstreKargoVar = ekstre.kargo !== 0 || (parcaliEkstre && Object.values(ekstre.parcalar!).some((p) => p.tur?.startsWith('DeliveryFee') || (p.tur === 'DeductionInvoices' && p.kargo !== 0)));
      // Toplu kargo faturasının (TY-K) sipariş satırı: ekstrede siparişe bağlı kargo yoksa gerçek tutar budur
      const faturaKargoDahil = !ekstreKargoVar && tyGercekKargo ? paketPayi(tyGercekKargo.dahil) : undefined;
      const kargoKesinlesti = ekstreKargoVar || faturaKargoDahil !== undefined;
      const tahminiKargoDahil = tahminiKargoNet !== undefined ? Math.round(tahminiKargoNet * 1.2) : undefined;
      const kargo = ekstreKargoVar ? ekstreKargo : faturaKargoDahil ?? tahminiKargoDahil;
      const kargoEksik = !kargoKesinlesti && tahminiKargoDahil === undefined;
      const beklenenEkstre = paketPayi(hakEdis(ekstre)) - stopajTahmini;
      const beklenen = ekstreKargoVar ? beklenenEkstre : (kargo !== undefined ? beklenenEkstre - kargo : undefined);
      // Kargo ayrı kargo faturasıyla kesildiyse siparişin kesinleşen hakedişi ekstre − o fatura kalemidir (beklenenle aynı tabandan)
      const kesinlesen = ekstre.banka !== undefined ? paketPayi(ekstre.banka) : (kargoKesinlesti ? beklenen : undefined);
      const kesintiKdvHaric = kargo === undefined ? undefined : Math.round((komisyon + kargo + hizmet) / 1.2);
      const netSatisKdvHaric = kalemlerdenKdvHaricGelir(brut - indirim - iade, kalemAgirliklari);
      const tamEksik = maliyetEksik || kargoEksik;
      const tahminiNetKar = !tamEksik && kesintiKdvHaric !== undefined ? netSatisKdvHaric - kesintiKdvHaric - urunMaliyeti : undefined;
      const karFarki = kargoKesinlesti && tahminiNetKar !== undefined && ilkTahminiNetKar !== undefined ? tahminiNetKar - ilkTahminiNetKar : undefined;
      return {
        musteriOdedigi,
        indirim,
        komisyon,
        kargoKesintisi: kargo,
        hizmetKesintisi: hizmet,
        stopaj,
        urunMaliyeti: maliyetEksik ? undefined : urunMaliyeti,
        maliyetEksik: tamEksik,
        eksikNeden: eksikNeden ?? (kargoEksik ? (tyTahmin.uyari ?? kargoEksikAciklama()) : undefined),
        tahminiNetKar,
        netMarj: tahminiNetKar !== undefined && netSatisKdvHaric > 0 ? tahminiNetKar / netSatisKdvHaric : undefined,
        kdvHaricGelir: netSatisKdvHaric,
        kesintiKdvHaric,
        beklenenHakedis: beklenen,
        kesinlesenHakedis: kesinlesen,
        mutabakatFarki: ekstre.banka !== undefined && kargoKesinlesti && kesinlesen !== undefined && beklenen !== undefined ? kesinlesen - beklenen : undefined,
        ...(ilkTahminiNetKar !== undefined ? { ilkTahminiNetKar } : {}),
        ...(karFarki !== undefined ? { karFarki } : {}),
        ...(!kargoKesinlesti ? { kargoTahmini: true } : {}),
        kargoKaynagi: ekstreKargoVar ? 'ekstre' : faturaKargoDahil !== undefined ? 'kargo-faturasi' : 'tarife',
        ...(kanalIndirimi ? { kanalIndirimi } : {}),
        ...(saticiIndirimi ? { saticiIndirimi, ...(indirimKarEtkisi !== undefined ? { indirimKarEtkisi } : {}) } : {}),
        ...(indirimAdlari?.length ? { indirimAdlari } : {}),
        kaynak: kargoKesinlesti ? 'kesinlesen-ekstre' : 'tahmini-tarife',
        not: !kargoKesinlesti
          ? [indirimNotu, `Komisyon ekstrede kesinleşti; kargo kesinti faturası bekleniyor (${tyTahmin.firmaAdi} ${tyTahmin.tarife ?? ''} tarifesiyle tahmini${tyTahmin.barem ? ', barem' : ''}).`].filter(Boolean).join(' ')
          : [indirimNotu, faturaKargoDahil !== undefined ? `Kargo, Trendyol kargo faturası detayından${tyGercekKargo?.desi !== undefined ? ` (${tyGercekKargo.desi} desi)` : ''}.` : undefined].filter(Boolean).join(' ') || undefined,
      };
    }

    if (tyTahminiKomisyonDahil === undefined) {
      // Komisyon bilinmese de satış geliri bilinir: ciro kaybolmaz, yalnız kâr hesaplanmaz (QA-01 P0-02/P0-03)
      return {
        musteriOdedigi,
        indirim: saticiIndirimi,
        urunMaliyeti: maliyetEksik ? undefined : urunMaliyeti,
        maliyetEksik: true,
        eksikNeden: eksikNeden ?? 'Satış anı Trendyol komisyon oranı kayıtlı değil (ekstre gelince kesinleşir)',
        kdvHaricGelir: satisKdvHaric,
        ...(kanalIndirimi ? { kanalIndirimi } : {}),
        ...(saticiIndirimi ? { saticiIndirimi, ...(indirimKarEtkisi !== undefined ? { indirimKarEtkisi } : {}) } : {}),
        ...(indirimAdlari?.length ? { indirimAdlari } : {}),
        kaynak: 'tahmini-tarife',
        not: indirimNotu,
      };
    }
    const komisyonNet = Math.round((tyTahminiKomisyonDahil * 100) / (100 + HIZMET_KDV));
    const kargoDahil = tahminiKargoNet !== undefined ? tahminiKargoNet + Math.round((tahminiKargoNet * HIZMET_KDV) / 100) : undefined;
    const stopaj = Math.round(satisKdvHaric * 100 / 10_000);
    const kesintiNet = tahminiKargoNet !== undefined ? komisyonNet + tahminiKargoNet : undefined;
    const hesabaYatan = kargoDahil !== undefined ? saticiGeliri - tyTahminiKomisyonDahil - kargoDahil - stopaj : undefined;
    const tahminiNetKar = !maliyetEksik && kesintiNet !== undefined ? satisKdvHaric - kesintiNet - urunMaliyeti : undefined;
    return {
      musteriOdedigi,
      indirim: 0,
      komisyon: tyTahminiKomisyonDahil,
      kargoKesintisi: kargoDahil,
      hizmetKesintisi: 0,
      stopaj,
      urunMaliyeti: maliyetEksik ? undefined : urunMaliyeti,
      maliyetEksik: maliyetEksik || tahminiKargoNet === undefined,
      eksikNeden: eksikNeden ?? (tahminiKargoNet === undefined ? (tyTahmin.uyari ?? kargoEksikAciklama()) : undefined),
      tahminiNetKar,
      netMarj: tahminiNetKar !== undefined && satisKdvHaric > 0 ? tahminiNetKar / satisKdvHaric : undefined,
      kdvHaricGelir: satisKdvHaric,
      kesintiKdvHaric: kesintiNet,
      beklenenHakedis: hesabaYatan,
      ...(tahminiNetKar !== undefined ? { ilkTahminiNetKar: tahminiNetKar } : {}),
      ...(kanalIndirimi ? { kanalIndirimi } : {}),
      ...(saticiIndirimi ? { saticiIndirimi, ...(indirimKarEtkisi !== undefined ? { indirimKarEtkisi } : {}) } : {}),
      ...(indirimAdlari?.length ? { indirimAdlari } : {}),
      kaynak: 'tahmini-tarife',
      kargoKaynagi: tyGercekKargo ? 'kargo-faturasi' : 'tarife',
      not: [indirimNotu, tyGercekKargo
        ? 'Komisyon tahmini; kargo Trendyol kargo faturası detayından.'
        : `Ekstre kesinleşene kadar kayıtlı komisyon ve ${tyTahmin.firmaAdi} ${tyTahmin.tarife ?? ''} kargo tarifesiyle${tyTahmin.barem ? ' (barem)' : ''} tahmini hesaplandı.`].filter(Boolean).join(' '),
    };
  }

  // 2) Hepsiburada: muhasebe servisinden (mpfinance) gerçekleşen satış/kesinti kayıtları varsa onları kullan, yoksa tarife üzerinden hesapla
  const hbKayitlari = finans?.hepsiburada.filter((x) => x.siparisNo === s.siparisNo && hbGrubu(x.tur) !== 'aktarim') ?? [];
  const hbSatisVar = hbKayitlari.some((x) => hbGrubu(x.tur) === 'satis');
  const siparisKargosu = siparisKargoKodu(s.kargoFirma);
  const kargoFirmasi = siparisKargosu ?? (finans?.hbAyar.kargoFirmasi ?? '');
  const hbTahminiKargoNet = !desiEksik && kargoFirmasi
    ? kargoTahmini({ kanal: 'hepsiburada', firma: kargoFirmasi, desi: Math.max(1, toplamDesi), gun: satisGunu }).net
    : undefined;

  // Satış anındaki HB tarife tahmini (komisyon geçmişini korur)
  let hbTahminiKomisyonNet: number | undefined = 0;
  if (finans) {
    for (const k of aktifKalemler) {
      if (k.komisyonTutari !== undefined) {
        // HB'nin sipariş satırındaki komisyon = oran × KDV dahil satış fiyatı (ör. %9 × 889 = 80,01); KDV bunun ÜSTÜNE eklenir.
        // Yani tutar zaten KDV hariçtir (06.12.2026: 1,2'ye bölünüyordu, komisyon 1/6 eksik çıkıyordu; fiyat ekranı ve oran yolu böyle).
        hbTahminiKomisyonNet += k.komisyonTutari;
        continue;
      }
      // Satış anındaki oran: kalemde sabitlenen oran, yoksa satış anına kadar kayda geçmiş oran.
      // Güncel oran/kategori önerisi geçmiş satışa uygulanmaz (QA-01 P0-02).
      const oranBp = k.komisyonBp ?? hbKomisyonBul(finans, k.urunId, satisAni);
      if (oranBp === undefined) { hbTahminiKomisyonNet = undefined; break; }
      hbTahminiKomisyonNet += Math.round(((k.tutar + (k.kanalIndirimi ?? 0)) * oranBp) / 10_000);
    }
  } else {
    hbTahminiKomisyonNet = undefined;
  }
  const hbIslemNet = finans?.hbAyar.islemBedeli ?? 0;
  const hbHizmetNet = finans?.hbAyar.hizmetBedeli ?? 0;
  const hbOdemeBp = finans?.hbAyar.odemeHizmetBp ?? 80;
  const hbOdemeNet = Math.round((satisKdvHaric * hbOdemeBp) / 10_000);
  const hbIlkTahminiNetKar = !maliyetEksik && hbTahminiKargoNet !== undefined && hbTahminiKomisyonNet !== undefined
    ? satisKdvHaric - (hbTahminiKomisyonNet + hbTahminiKargoNet + hbIslemNet + hbHizmetNet + hbOdemeNet) - urunMaliyeti
    : undefined;

  if (hbSatisVar && finans) {
    let netSatisBrut = 0;
    let komisyonDahil = 0, komisyonHaric = 0;
    let kargoDahil = 0, kargoHaric = 0, hbKargoVar = false;
    let hizmetDahil = 0, hizmetHaric = 0;
    let stopaj = 0;
    for (const x of hbKayitlari) {
      const g = hbGrubu(x.tur);
      const giderYonu = x.gelir ? -1 : 1; // satıcıdan kesilen gider pozitif, iade/düzeltme negatif
      if (g === 'satis' || g === 'iade') {
        netSatisBrut += x.gelir ? x.tutar : -x.tutar;
      } else if (g === 'kampanya' && x.gelir) {
        // Platformun satıcı lehine yansıttığı kampanya/kupon hakedişi brüt satış gelirine eklenir
        netSatisBrut += x.tutar;
      } else if (g === 'komisyon' || g === 'kampanya') {
        komisyonDahil += giderYonu * x.tutar;
        komisyonHaric += giderYonu * x.net;
      } else if (g === 'kargo') {
        hbKargoVar = true;
        kargoDahil += giderYonu * x.tutar;
        kargoHaric += giderYonu * x.net;
      } else if (g === 'stopaj') {
        stopaj += giderYonu * x.tutar;
      } else if (g !== 'kdv') {
        // islem, hizmet, odemeServisi (PaymentServiceCostReflection: %0,80 + %20 KDV), ceza, reklam, diger: x.net gerçek KDV hariç tutardır
        hizmetDahil += giderYonu * x.tutar;
        hizmetHaric += giderYonu * x.net;
      }
    }
    const pNetSatisBrut = paketPayi(netSatisBrut);
    const netSatisKdvHaric = kalemlerdenKdvHaricGelir(pNetSatisBrut, kalemAgirliklari);
    // 06.12.2026: HB muhasebe servisi satış ve stopaj kaydını hemen, komisyon ve ödeme hizmet yansıtması (PaymentServiceCostReflection)
    // kayıtlarını sonra gönderebiliyor. Kayıt gelene kadar tahmin düşülür; kayıt gelince yalnız gerçek kayıt kullanılır (çift düşüm yok).
    const hbKomisyonKaydiVar = hbKayitlari.some((x) => hbGrubu(x.tur) === 'komisyon');
    const komisyonTahmini = !hbKomisyonKaydiVar && hbTahminiKomisyonNet !== undefined && hbTahminiKomisyonNet > 0;
    const tahminiKomNet = komisyonTahmini ? hbTahminiKomisyonNet! : 0;
    const tahminiKomDahil = komisyonTahmini ? tahminiKomNet + Math.round((tahminiKomNet * HIZMET_KDV) / 100) : 0;
    const hbOdemeKaydiVar = hbKayitlari.some((x) => hbGrubu(x.tur) === 'odemeServisi');
    const odemeTahminiNet = !hbOdemeKaydiVar && hbOdemeBp > 0 ? Math.round((netSatisKdvHaric * hbOdemeBp) / 10_000) : 0;
    const odemeTahminiDahil = odemeTahminiNet > 0 ? odemeTahminiNet + Math.round((odemeTahminiNet * HIZMET_KDV) / 100) : 0;
    const odemeTahmini = odemeTahminiNet > 0;
    const pKomDahil = paketPayi(komisyonDahil) + tahminiKomDahil;
    const pKomHaric = paketPayi(komisyonHaric) + tahminiKomNet;
    const pHizDahil = paketPayi(hizmetDahil) + odemeTahminiDahil;
    const pHizHaric = paketPayi(hizmetHaric) + odemeTahminiNet;
    const pStopaj = paketPayi(stopaj);
    const kargoTahmini = !hbKargoVar;
    const pKargoHaric = hbKargoVar ? paketPayi(kargoHaric) : hbTahminiKargoNet;
    const pKargoDahil = hbKargoVar
      ? paketPayi(kargoDahil)
      : (hbTahminiKargoNet !== undefined ? hbTahminiKargoNet + Math.round((hbTahminiKargoNet * HIZMET_KDV) / 100) : undefined);
    const kargoEksik = kargoTahmini && hbTahminiKargoNet === undefined;
    const kesintiKdvHaric = pKargoHaric !== undefined ? pKomHaric + pKargoHaric + pHizHaric : undefined;
    const tamEksik = maliyetEksik || kargoEksik;
    const tahminiNetKar = !tamEksik && kesintiKdvHaric !== undefined ? netSatisKdvHaric - kesintiKdvHaric - urunMaliyeti : undefined;
    const kayitToplami = paketPayi(hbKayitlari.reduce((t, x) => t + hbIsaretli(x), 0)) - tahminiKomDahil - odemeTahminiDahil;
    const beklenen = kargoTahmini
      ? (pKargoDahil !== undefined ? kayitToplami - pKargoDahil : undefined)
      : kayitToplami;
    const kesinlesen = !kargoTahmini && !komisyonTahmini && !odemeTahmini && hbKayitlari.every(hbOdendi) ? kayitToplami : undefined;
    const karFarki = !kargoTahmini && !komisyonTahmini && !odemeTahmini && tahminiNetKar !== undefined && hbIlkTahminiNetKar !== undefined ? tahminiNetKar - hbIlkTahminiNetKar : undefined;
    return {
      musteriOdedigi,
      indirim: saticiIndirimi,
      komisyon: pKomDahil,
      kargoKesintisi: pKargoDahil,
      hizmetKesintisi: pHizDahil,
      stopaj: pStopaj,
      urunMaliyeti: maliyetEksik ? undefined : urunMaliyeti,
      maliyetEksik: tamEksik,
      eksikNeden: eksikNeden ?? (kargoEksik ? kargoEksikAciklama(Boolean(kargoFirmasi)) : undefined),
      tahminiNetKar,
      netMarj: tahminiNetKar !== undefined && netSatisKdvHaric > 0 ? tahminiNetKar / netSatisKdvHaric : undefined,
      kdvHaricGelir: netSatisKdvHaric,
      kesintiKdvHaric,
      beklenenHakedis: beklenen,
      kesinlesenHakedis: kesinlesen,
      ...(hbIlkTahminiNetKar !== undefined ? { ilkTahminiNetKar: hbIlkTahminiNetKar } : {}),
      ...(karFarki !== undefined ? { karFarki } : {}),
      ...(kargoTahmini ? { kargoTahmini: true } : {}),
      ...(odemeTahmini ? { hizmetTahmini: true } : {}),
      ...(kanalIndirimi ? { kanalIndirimi } : {}),
      ...(saticiIndirimi ? { saticiIndirimi, ...(indirimKarEtkisi !== undefined ? { indirimKarEtkisi } : {}) } : {}),
      ...(indirimAdlari?.length ? { indirimAdlari } : {}),
      kaynak: kargoTahmini || komisyonTahmini || odemeTahmini ? 'tahmini-tarife' : 'kesinlesen-ekstre',
      not: [
        indirimNotu,
        komisyonTahmini ? 'Hepsiburada komisyon kaydı henüz gelmedi; siparişte bildirilen komisyon düşüldü.' : undefined,
        odemeTahmini ? 'Hepsiburada ödeme hizmet bedeli (%0,80 + KDV) faturası gelene kadar tahmini düşüldü.' : undefined,
        kargoTahmini
          ? 'Hepsiburada satış kaydı alındı; kargo faturası gelene kadar kargo tarifeden tahmin edildi.'
          : 'Hepsiburada muhasebe servisinden gelen gerçek kayıtlarla hesaplandı.',
      ].filter(Boolean).join(' '),
    };
  }

  if (hbTahminiKomisyonNet === undefined || !finans) {
    return {
      musteriOdedigi,
      indirim: saticiIndirimi,
      urunMaliyeti: maliyetEksik ? undefined : urunMaliyeti,
      maliyetEksik: true,
      eksikNeden: eksikNeden ?? 'Satış anı Hepsiburada komisyon oranı kayıtlı değil (muhasebe kaydı gelince kesinleşir)',
      kdvHaricGelir: satisKdvHaric,
      ...(kanalIndirimi ? { kanalIndirimi } : {}),
      ...(saticiIndirimi ? { saticiIndirimi, ...(indirimKarEtkisi !== undefined ? { indirimKarEtkisi } : {}) } : {}),
      ...(indirimAdlari?.length ? { indirimAdlari } : {}),
      kaynak: 'tahmini-tarife',
      not: indirimNotu,
    };
  }

  const hbKomisyonKdv = Math.round((hbTahminiKomisyonNet * HIZMET_KDV) / 100);
  const hbKargoKdv = hbTahminiKargoNet !== undefined ? Math.round((hbTahminiKargoNet * HIZMET_KDV) / 100) : 0;
  const hbIslemKdv = Math.round((hbIslemNet * HIZMET_KDV) / 100);
  const hbHizmetKdv = Math.round((hbHizmetNet * HIZMET_KDV) / 100);
  const hbOdemeKdv = Math.round((hbOdemeNet * HIZMET_KDV) / 100);
  const hbStopaj = Math.round((satisKdvHaric * finans.hbAyar.stopajBp) / 10_000);
  const hbKesintiNet = hbTahminiKargoNet !== undefined ? hbTahminiKomisyonNet + hbTahminiKargoNet + hbIslemNet + hbHizmetNet + hbOdemeNet : undefined;
  const hbKesintiDahil = hbTahminiKargoNet !== undefined
    ? (hbTahminiKomisyonNet + hbKomisyonKdv) + (hbTahminiKargoNet + hbKargoKdv) + (hbIslemNet + hbIslemKdv) + (hbHizmetNet + hbHizmetKdv) + (hbOdemeNet + hbOdemeKdv)
    : undefined;
  const hbHesabaYatan = hbKesintiDahil !== undefined ? saticiGeliri - hbKesintiDahil - hbStopaj : undefined;

  return {
    musteriOdedigi,
    indirim: 0,
    komisyon: hbTahminiKomisyonNet + hbKomisyonKdv,
    kargoKesintisi: hbTahminiKargoNet === undefined ? undefined : hbTahminiKargoNet + hbKargoKdv,
    hizmetKesintisi: (hbIslemNet + hbIslemKdv) + (hbHizmetNet + hbHizmetKdv) + (hbOdemeNet + hbOdemeKdv),
    stopaj: hbStopaj,
    urunMaliyeti: maliyetEksik ? undefined : urunMaliyeti,
    maliyetEksik: maliyetEksik || hbTahminiKargoNet === undefined,
    eksikNeden: eksikNeden ?? (hbTahminiKargoNet === undefined ? kargoEksikAciklama(Boolean(kargoFirmasi)) : undefined),
    tahminiNetKar: hbIlkTahminiNetKar,
    netMarj: hbIlkTahminiNetKar !== undefined && satisKdvHaric > 0 ? hbIlkTahminiNetKar / satisKdvHaric : undefined,
    kdvHaricGelir: satisKdvHaric,
    kesintiKdvHaric: hbKesintiNet,
    beklenenHakedis: hbHesabaYatan,
    ...(hbIlkTahminiNetKar !== undefined ? { ilkTahminiNetKar: hbIlkTahminiNetKar } : {}),
    ...(kanalIndirimi ? { kanalIndirimi } : {}),
    ...(saticiIndirimi ? { saticiIndirimi, ...(indirimKarEtkisi !== undefined ? { indirimKarEtkisi } : {}) } : {}),
    ...(indirimAdlari?.length ? { indirimAdlari } : {}),
    kaynak: 'tahmini-tarife',
    not: [indirimNotu, 'Kayıtlı tarife üzerinden tahmini hesaplandı.'].filter(Boolean).join(' '),
  };
}

export function siparisMerkeziOlustur(girdi: SiparisMerkeziGirdisi): SiparisMerkeziKaydi[] {
  const { webSiparisleri, pazaryeriSiparisleri, magaza, finans, envanter } = girdi;
  const simdi = girdi.simdi ?? Date.now();
  const durumBul = girdi.kanalDurumuBul ?? pazaryeriApiDurumu;
  const urunHaritasi = new Map(magaza.urunler.map((u) => [u.id, u]));
  const setHaritasi = new Map(magaza.setler.map((s) => [s.id, s]));
  const kdvBul = finans ? kdvBulucu(finans, envanter) : () => 20;

  const adayHaritasi = new Map<string, FaturaAdayi>();
  if (finans) {
    for (const a of faturaAdaylari(finans, webSiparisleri, pazaryeriSiparisleri, envanter)) {
      adayHaritasi.set(a.anahtar, a);
    }
  }
  const faturaHaritasi = new Map<string, FaturaKaydi>();
  if (finans) {
    for (const f of finans.faturalar) {
      if (!f.iptal) faturaHaritasi.set(`${f.kanal}:${f.kayit}`, f);
    }
  }
  const belgeHaritasi = new Map<string, Belge[]>();
  if (finans) {
    for (const b of finans.belgeler) {
      const mevcut = belgeHaritasi.get(b.siparisNo) ?? [];
      mevcut.push(b);
      belgeHaritasi.set(b.siparisNo, mevcut);
    }
  }

  const sonuc: SiparisMerkeziKaydi[] = [];

  // ==================== 1. WEB SİPARİŞLERİ ====================
  for (const s of webSiparisleri) {
    const anahtar = 'web:' + s.no;
    const testSiparisi = Boolean(s.paytr?.test);
    const iadeMi = iadeEdildi(s);
    const iptalMi = s.durum === 'iptal' || iadeMi;
    const belgeler = belgeHaritasi.get(s.no) ?? [];
    const gecerliBelgeler = belgeler.filter(belgeGecerli);
    const paketlendiNotu = s.gecmis.some((g) => (g.not ?? '').includes('paketlendi'));

    let asama: SiparisAsamasi;
    if (iptalMi) asama = 'iptal-iade';
    else if (s.durum === 'odeme-bekliyor') asama = 'yeni';
    else if (s.durum === 'odendi') asama = 'hazirlanacak';
    else if (s.durum === 'hazirlaniyor') {
      asama = paketlendiNotu || gecerliBelgeler.some((b) => b.tur === 'paket' || b.tur === 'fis') ? 'kargoya-hazir' : 'hazirlaniyor';
    } else if (s.durum === 'kargoda') asama = 'kargoda';
    else asama = 'tamamlandi';

    const zamanMs = Date.parse(s.tarih) || 0;
    const paytrGecikti = Boolean(s.paytr && s.paytr.sonuc === 'bekliyor' && simdi - zamanMs > 60 * 60_000);
    const havaleBekliyor = !s.paytr && s.durum === 'odeme-bekliyor';

    const odeme: SiparisMerkeziKaydi['odeme'] = testSiparisi
      ? { durum: 'test', etiket: 'PayTR Test', renk: 'gri' }
      : s.paytr?.sonuc === 'basarisiz'
        ? { durum: 'basarisiz', etiket: s.paytr.hataKodu ? `Ödeme başarısız: ${paytrHataAciklamasi(s.paytr.hataKodu).ad}` : 'Ödeme başarısız', renk: 'kirmizi' }
        : paytrGecikti
          ? { durum: 'gecikti', etiket: 'PayTR gecikti (>1 sa)', renk: 'kirmizi' }
          : s.durum === 'odeme-bekliyor'
            ? { durum: 'bekliyor', etiket: havaleBekliyor ? 'Havale onayı bekliyor' : odemeEtiketi(s), renk: 'turuncu' }
            : iptalMi
              ? { durum: 'iptal', etiket: iadeMi ? 'İade tamamlandı' : 'İptal', renk: 'gri' }
              : { durum: 'onayli', etiket: odemeEtiketi(s), renk: 'yesil' };

    const stokEksik = Boolean(stokAyrilamadi(s) && !iptalMi);
    const stok: SiparisMerkeziKaydi['stok'] = testSiparisi
      ? { durum: 'test-izole', etiket: 'Test (stok düşmez)', renk: 'gri', eksikAdet: 0, eslesmeyenAdet: 0 }
      : stokEksik
        ? { durum: 'eksik', etiket: 'Stok açığı var', renk: 'kirmizi', eksikAdet: 1, eslesmeyenAdet: 0 }
        : s.stokDusuldu
          ? { durum: 'ayrildi', etiket: 'Ortak depodan ayrıldı', renk: 'yesil', eksikAdet: 0, eslesmeyenAdet: 0 }
          : { durum: 'bekliyor', etiket: iptalMi ? 'Stok korundu' : 'Ödeme bekliyor', renk: 'gri', eksikAdet: 0, eslesmeyenAdet: 0 };

    const faturaGerekli = onayliSatis(s);
    const fatura = faturaBoyutuOlustur(faturaGerekli, faturaHaritasi.get(anahtar), adayHaritasi.get(anahtar));

    const kargoBag = siparisKargoBaglantisi(s, magaza.site.kargo);
    const kargodaGecenMs = s.durum === 'kargoda'
      ? simdi - (Date.parse([...s.gecmis].reverse().find((g) => g.durum === 'kargoda')?.tarih ?? s.tarih) || zamanMs)
      : 0;
    const kargo: SiparisMerkeziKaydi['kargo'] = iptalMi
      ? { durum: 'iptal', etiket: iadeMi ? 'İade edildi' : 'Gönderilmeyecek', renk: 'gri', firma: s.kargoFirma, takipNo: s.kargoTakip }
      : s.durum === 'teslim-edildi'
        ? { durum: 'teslim', etiket: 'Teslim edildi', renk: 'yesil', firma: kargoBag?.firma ?? s.kargoFirma, takipNo: s.kargoTakip, takipUrl: kargoBag?.url }
        : s.durum === 'kargoda'
          ? { durum: 'kargoda', etiket: s.kargoTakip ? `Kargoda · ${s.kargoTakip}` : 'Kargoda', renk: 'yesil', firma: kargoBag?.firma ?? s.kargoFirma, takipNo: s.kargoTakip, takipUrl: kargoBag?.url }
          : asama === 'kargoya-hazir'
            ? { durum: 'etiket-hazir', etiket: 'Paketlendi · Takip no bekliyor', renk: 'altin' }
            : s.durum === 'odeme-bekliyor'
              ? { durum: 'bekliyor', etiket: 'Ödeme bekleniyor', renk: 'gri' }
              : { durum: 'hazirlanacak', etiket: 'Kargoya hazırlanacak', renk: 'turuncu' };

    const iade: SiparisMerkeziKaydi['iade'] = iadeMi
      ? { durum: 'tamamlandi', etiket: 'İade tamamlandı', renk: 'gri', bekleyenKalemler: 0 }
      : { durum: 'yok', renk: 'gri', bekleyenKalemler: 0 };

    const entegrasyon: SiparisMerkeziKaydi['entegrasyon'] = {
      ortam: 'web',
      testSiparisi,
      etiket: testSiparisi ? 'Test Siparişi' : undefined,
      uyari: testSiparisi ? 'PayTR test modunda oluşturulmuş kayıt; canlı stoğu ve ciroyu etkilemez.' : undefined,
    };

    const eksikIsler: { etiket: string; renk: RozetRenk }[] = [];
    const uyarilar: string[] = [];
    if (testSiparisi) uyarilar.push('Bu bir test siparişidir; ciroya ve ortak stoğa dahil edilmez.');
    if (stokEksik) {
      eksikIsler.push({ etiket: 'Stok açığı', renk: 'kirmizi' });
      uyarilar.push('Ödeme alındı ancak stok yetersizdi. Gönderime geçmeden önce stoğu ayırın veya siparişi iptal edin.');
    }
    if (paytrGecikti) {
      eksikIsler.push({ etiket: 'PayTR gecikti', renk: 'kirmizi' });
      uyarilar.push('1 saatten uzun süredir ödeme sonucu gelmedi; PayTR Mağaza Paneli’nden kontrol edin.');
    }
    if (havaleBekliyor) {
      eksikIsler.push({ etiket: 'Havale kontrolü', renk: 'turuncu' });
    }
    if (!testSiparisi && (s.durum === 'odendi' || s.durum === 'hazirlaniyor') && !stokEksik) {
      eksikIsler.push({ etiket: s.durum === 'odendi' ? 'Hazırlanacak' : 'Takip no girilecek', renk: 'turuncu' });
    }
    if (fatura.asama === 'kesilecek') {
      eksikIsler.push({ etiket: 'Fatura kesilecek (1/3)', renk: s.durum === 'kargoda' || s.durum === 'teslim-edildi' ? 'kirmizi' : 'turuncu' });
    } else if (fatura.asama === 'kaydedildi') {
      eksikIsler.push({ etiket: fatura.hataMesaji ? 'Fatura iletim hatası' : 'Fatura iletilecek (2/3)', renk: fatura.hataMesaji ? 'kirmizi' : 'turuncu' });
    }
    const teslimatKontrolZamani = s.durum === 'kargoda' && kargodaGecenMs >= 5 * GUN_MS;
    if (teslimatKontrolZamani) {
      eksikIsler.push({ etiket: 'Teslimat kontrolü (5+ gün)', renk: 'altin' });
    }
    if (iptalMi && s.kargoTakip) {
      uyarilar.push(`İptal edilen siparişte kargo takip numarası kayıtlı (${s.kargoTakip}); kargo firmasından gönderiyi durdurun.`);
    }

    let birincilIslem: BirincilIslem;
    let islemBekliyorMu = false;
    if (testSiparisi) {
      birincilIslem = { kod: 'incele', etiket: 'Test Kaydını İncele', aciklama: 'Test siparişi canlı iş listesine dahil edilmez.', tur: 'bilgi', sekme: 'gecmis' };
    } else if (stokEksik) {
      islemBekliyorMu = true;
      birincilIslem = { kod: 'stok-coz', etiket: 'Stoğu Ayır / Çöz', aciklama: 'Depo stoğunu kontrol edip sipariş için stoğu ayırın.', tur: 'uyari', sekme: 'islemler', odak: 'stok' };
    } else if (paytrGecikti) {
      islemBekliyorMu = true;
      birincilIslem = { kod: 'paytr-kontrol', etiket: 'PayTR’de Kontrol Et', aciklama: 'Ödeme bildirimi 1 saattir gelmedi; PayTR panelinden kontrol edin.', tur: 'uyari', sekme: 'islemler', odak: 'durum' };
    } else if (havaleBekliyor) {
      islemBekliyorMu = true;
      birincilIslem = { kod: 'odeme-onayla', etiket: 'Ödemeyi Onayla', aciklama: 'Havale/EFT hesaba geçtiyse onaylayıp hazırlığa geçirin.', tur: 'birincil', sekme: 'islemler', odak: 'durum' };
    } else if (s.durum === 'odendi') {
      islemBekliyorMu = true;
      birincilIslem = { kod: 'web-hazirla', etiket: 'Hazırlamaya Başla', aciklama: 'Siparişi depo hazırlık aşamasına geçirir.', tur: 'birincil', sekme: 'islemler', odak: 'durum' };
    } else if (s.durum === 'hazirlaniyor') {
      islemBekliyorMu = true;
      birincilIslem = {
        kod: 'web-kargola',
        etiket: 'Kargoya Ver (Takip No Gir)',
        aciklama: fatura.asama === 'kesilecek' ? 'Kargo takip numarasını girin ve GİB faturasını kaydedin.' : 'Kargo firması ve takip numarasını kaydedin.',
        tur: 'birincil',
        sekme: 'islemler',
        odak: 'durum',
      };
    } else if (fatura.asama === 'kesilecek') {
      islemBekliyorMu = true;
      birincilIslem = { kod: 'fatura-kes', etiket: 'Faturayı Kes (1/3)', aciklama: 'GİB e-Arşiv faturasını kesip fatura numarasını kaydedin.', tur: 'uyari', sekme: 'islemler', odak: 'fatura' };
    } else if (fatura.asama === 'kaydedildi') {
      islemBekliyorMu = true;
      birincilIslem = {
        kod: 'fatura-ilet',
        etiket: fatura.hataMesaji ? 'Fatura İletimini Tekrarla (2/3)' : 'Faturayı Müşteriye İlet (2/3)',
        aciklama: fatura.hataMesaji ?? 'Kaydedilen faturayı müşteriye e-posta ile gönderin veya elle iletildi işaretleyin.',
        tur: fatura.hataMesaji ? 'uyari' : 'birincil',
        sekme: 'islemler',
        odak: 'fatura',
      };
    } else if (s.durum === 'kargoda') {
      islemBekliyorMu = teslimatKontrolZamani;
      birincilIslem = {
        kod: 'web-teslim',
        etiket: 'Teslim Edildi İşaretle',
        aciklama: 'Kargo müşteriye ulaştığında siparişi tamamlayın.',
        tur: teslimatKontrolZamani ? 'birincil' : 'ikincil',
        sekme: 'islemler',
        odak: 'durum',
      };
    } else if (adayHaritasi.get(anahtar)?.iade?.belgeGerekli) {
      islemBekliyorMu = true;
      birincilIslem = {
        kod: 'fatura-kes',
        etiket: 'İade/İptal Belgesi Kaydet',
        aciklama: adayHaritasi.get(anahtar)!.iade!.aciklama,
        tur: 'uyari',
        sekme: 'islemler',
        odak: 'fatura',
      };
    } else {
      birincilIslem = { kod: 'tamam', etiket: 'Detayı Gör', aciklama: 'Sipariş tamamlandı.', tur: 'ikincil', sekme: 'gecmis' };
    }

    const kontrolGerekli = !testSiparisi && (stokEksik || paytrGecikti || fatura.hataMesaji !== undefined || belgeler.some((b) => b.durum === 'hata'));
    const kalemler: SiparisKalemGorunumu[] = s.kalemler.map((k, idx) => {
      const gorsel = k.tip === 'set'
        ? setHaritasi.get(k.id)?.gorsel?.src ?? urunHaritasi.get(k.parcalar[0]?.urunId ?? '')?.gorseller?.[0]?.src
        : urunHaritasi.get(k.id)?.gorseller?.[0]?.src;
      return {
        anahtar: `${k.tip}:${k.id}:${idx}`,
        ad: k.ad,
        adet: k.adet,
        birimKurus: Math.round(k.birimFiyat * 100),
        toplamKurus: Math.round(k.toplam * 100),
        gorsel,
        sku: k.sku,
        urunId: k.tip === 'urun' ? k.id : undefined,
        eslesmeyen: false,
        eksikStok: 0,
        iadeBekliyor: false,
      };
    });
    const musteriAdi = `${s.musteri.ad} ${s.musteri.soyad}`.trim();
    const ilkKalem = s.kalemler[0];
    const kalemOzeti = ilkKalem
      ? `${ilkKalem.adet}× ${ilkKalem.ad}${s.kalemler.length > 1 ? ` +${s.kalemler.length - 1} çeşit` : ''}`
      : '—';
    const oncelikPuani = testSiparisi ? 0
      : (stokEksik || paytrGecikti ? 90 : 0)
        + (s.durum === 'odendi' || s.durum === 'hazirlaniyor' ? 60 : 0)
        + (fatura.asama === 'kesilecek' || fatura.asama === 'kaydedildi' ? 40 : 0)
        + (havaleBekliyor ? 35 : 0);

    sonuc.push({
      anahtar,
      kanal: 'web',
      kanalAdi: 'Web Sitesi',
      no: s.no,
      tarih: s.tarih,
      zamanMs,
      musteriAdi,
      telefon: s.musteri.tel,
      eposta: s.musteri.eposta,
      konum: [s.teslimat.ilce, s.teslimat.il].filter(Boolean).join(' / '),
      adres: `${s.teslimat.adres} ${s.teslimat.ilce}/${s.teslimat.il}`.trim(),
      kalemOzeti,
      ilkGorsel: kalemler[0]?.gorsel,
      toplamAdet: s.kalemler.reduce((t, k) => t + k.adet, 0),
      tutarKurus: Math.round(s.toplam * 100),
      detayHref: '/yonetim/siparisler/' + encodeURIComponent(s.no),
      paketleHref: (s.durum === 'odendi' || s.durum === 'hazirlaniyor') && !stokEksik
        ? '/yonetim/siparisler/hazirlik/paketle?id=' + encodeURIComponent(anahtar)
        : undefined,
      asama,
      asamaEtiketi: ASAMA_ADLARI[asama],
      asamaRenk: ASAMA_RENKLERI[asama],
      hamDurumAdi: iadeMi ? 'İade tamamlandı' : SIPARIS_DURUM_ADLARI[s.durum],
      adimlar: ilerlemeAdimlariOlustur(asama),
      odeme,
      stok,
      fatura,
      kargo,
      iade,
      entegrasyon,
      kazanc: webKazancHesapla(s, finans, kdvBul, finans?.hbAyar.kargoFirmasi || 'aras', testSiparisi),
      kalemler,
      eksikIsler,
      uyarilar,
      birincilIslem,
      islemBekliyorMu,
      kontrolGerekli,
      oncelikPuani,
      aramaMetni: [s.no, musteriAdi, s.musteri.tel, s.musteri.eposta, s.teslimat.il, s.teslimat.ilce, s.kargoTakip, ...s.kalemler.map((k) => `${k.ad} ${k.sku ?? ''}`)].filter(Boolean).join(' ').toLocaleLowerCase('tr-TR'),
      web: s,
      belgeler,
    });
  }

  // ==================== 2. PAZARYERİ SİPARİŞLERİ ====================
  for (const s of pazaryeriSiparisleri) {
    const anahtar = s.id;
    const faturaAnahtari = `${s.kanal}:${s.id}`;
    const apiDurumu = durumBul(s.kanal);
    const testKaydi = testKaydiMi(s) || apiDurumu === 'test';
    const testSiparisi = Boolean(testKaydi || s.stokDisi);
    const gecmisMetin = s.gecmis.map((g) => g.not ?? '').join(' · ');
    const toplamaBildirildi = gecmisMetin.includes('toplanıyor') || ['Picking', 'Invoiced', 'ReadyToShip'].includes(s.hamDurum);
    const hbPaketlendi = gecmisMetin.includes('Hepsiburada’da paketlendi') || ['Packaged', 'ReadyToShip'].includes(s.hamDurum) || Boolean(s.paketNo || s.kargoTakip);

    let asama: SiparisAsamasi;
    if (['iptal', 'iade', 'teslim-edilemedi'].includes(s.durum)) {
      asama = 'iptal-iade';
    } else if (s.durum === 'onay-bekliyor') {
      asama = 'yeni';
    } else if (s.durum === 'teslim-edildi') {
      asama = 'tamamlandi';
    } else if (s.durum === 'kargoda') {
      asama = 'kargoda';
    } else if (s.kanal === 'trendyol') {
      if (s.hamDurum === 'Created' && !gecmisMetin.includes('toplanıyor')) asama = 'hazirlanacak';
      else if (s.kargoTakip || s.hamDurum === 'ReadyToShip') asama = 'kargoya-hazir';
      else asama = 'hazirlaniyor';
    } else {
      // Hepsiburada
      if (!hbPaketlendi && s.durum === 'yeni') asama = 'hazirlanacak';
      else if (s.kargoTakip || s.paketNo || hbPaketlendi) asama = 'kargoya-hazir';
      else asama = 'hazirlaniyor';
    }

    const pyKargoUrl = (() => {
      if (!s.kargoTakip || !s.kargoFirma) return undefined;
      const firmaKucuk = s.kargoFirma.toLocaleLowerCase('tr-TR');
      const sablon = KARGO_SABLONLARI.find((k) => firmaKucuk.includes(k.ad.split(' ')[0]!.toLocaleLowerCase('tr-TR')));
      return sablon ? takipBaglantisi(sablon.url, s.kargoTakip) : undefined;
    })();

    const eslesmeyenAdet = s.stokDisi
      ? 0
      : s.kalemler.filter((k) => STOK_AKTIF.has(k.durum) && (!k.urunId || (k.stok === 'yok' && !urunHaritasi.has(k.urunId)))).length;
    const eksikAdet = s.stokDisi ? 0 : s.kalemler.reduce((t, k) => t + (k.eksik ?? 0), 0);
    const iadeBekleyenSayi = s.stokDisi ? 0 : s.kalemler.filter(kalemIadeBekliyor).length;
    // 06.12.2026: müşteri kargoyu teslim almadı (Trendyol/HB "UnDelivered") — iade değil; paket satıcıya geri dönüyor.
    // Kendi etiketiyle görünür; geri gelince yapılacak iş aynı (satılabilir/satılamaz işaretle, stok geri eklenir).
    const teslimAlinmadi = s.durum === 'teslim-edilemedi';

    const odeme: SiparisMerkeziKaydi['odeme'] = testSiparisi
      ? { durum: 'test', etiket: testKaydi ? 'SIT Test Kaydı' : 'Başlangıç öncesi (izole)', renk: 'gri' }
      : s.durum === 'onay-bekliyor'
        ? { durum: 'bekliyor', etiket: `${KANALLAR[s.kanal]} onayı bekliyor`, renk: 'turuncu' }
        : s.durum === 'iptal'
          ? { durum: 'iptal', etiket: 'İptal edildi', renk: 'gri' }
          : { durum: 'onayli', etiket: `${KANALLAR[s.kanal]} tahsil etti`, renk: 'yesil' };

    const stok: SiparisMerkeziKaydi['stok'] = testSiparisi
      ? { durum: 'test-izole', etiket: testKaydi ? 'Test ortamı (stok düşmez)' : 'Başlangıç öncesi (stok düşmez)', renk: 'gri', eksikAdet: 0, eslesmeyenAdet: 0 }
      : eslesmeyenAdet > 0 || eslesmeyenVar(s)
        ? { durum: 'eslesmeyen', etiket: `${Math.max(1, eslesmeyenAdet)} ürün eşleşmedi`, renk: 'kirmizi', eksikAdet, eslesmeyenAdet: Math.max(1, eslesmeyenAdet) }
        : eksikAdet > 0 || fazlaSatisVar(s)
          ? { durum: 'eksik', etiket: `${Math.max(1, eksikAdet)} adet stok açığı`, renk: 'kirmizi', eksikAdet: Math.max(1, eksikAdet), eslesmeyenAdet: 0 }
          : iadeBekleyenSayi > 0
            ? { durum: 'iade-bekliyor', etiket: teslimAlinmadi ? 'Geri dönen kargo bekleniyor' : 'İade depo kontrolü bekliyor', renk: 'turuncu', eksikAdet: 0, eslesmeyenAdet: 0 }
            : s.kalemler.some((k) => k.stok === 'geri-alindi')
              ? { durum: 'iade-eklendi', etiket: 'İade stoğa eklendi', renk: 'yesil', eksikAdet: 0, eslesmeyenAdet: 0 }
              : s.kalemler.some((k) => k.stok === 'hasarli')
                ? { durum: 'iade-satilamaz', etiket: 'İade satılamaz ayrıldı', renk: 'gri', eksikAdet: 0, eslesmeyenAdet: 0 }
                : s.kalemler.some((k) => k.stok === 'dusuldu')
                  ? { durum: 'ayrildi', etiket: 'Ortak depodan düşüldü', renk: 'yesil', eksikAdet: 0, eslesmeyenAdet: 0 }
                  : { durum: 'bekliyor', etiket: 'Stok işlemi yok', renk: 'gri', eksikAdet: 0, eslesmeyenAdet: 0 };

    const faturaGerekli = !testSiparisi && s.durum !== 'onay-bekliyor' && s.kalemler.some((k) => SATIS_DURUMLARI.has(k.durum));
    const fatura = faturaBoyutuOlustur(faturaGerekli, faturaHaritasi.get(faturaAnahtari), adayHaritasi.get(faturaAnahtari));

    const sonKargoMs = Date.parse(s.sonKargoTarihi ?? '');
    const kargoAktif = ['yeni', 'hazirlaniyor', 'bolundu', 'bilinmiyor'].includes(s.durum);
    const kalanSaat = kargoAktif && Number.isFinite(sonKargoMs) ? Math.round((sonKargoMs - simdi) / SAAT_MS) : undefined;
    const kargoGecikti = kalanSaat !== undefined && kalanSaat < 0;

    const kargo: SiparisMerkeziKaydi['kargo'] = ['iptal', 'iade', 'teslim-edilemedi'].includes(s.durum)
      ? { durum: 'iptal', etiket: PY_DURUM_ADLARI[s.durum], renk: 'gri', firma: s.kargoFirma, takipNo: s.kargoTakip, takipUrl: pyKargoUrl }
      : s.durum === 'teslim-edildi'
        ? { durum: 'teslim', etiket: 'Teslim edildi', renk: 'yesil', firma: s.kargoFirma, takipNo: s.kargoTakip, takipUrl: pyKargoUrl }
        : s.durum === 'kargoda'
          ? { durum: 'kargoda', etiket: s.kargoTakip ? `Kargoda · ${s.kargoTakip}` : 'Kargoda', renk: 'yesil', firma: s.kargoFirma, takipNo: s.kargoTakip, takipUrl: pyKargoUrl }
          : kargoGecikti
            ? { durum: 'gecikti', etiket: 'Son kargo süresi geçti!', renk: 'kirmizi', firma: s.kargoFirma, takipNo: s.kargoTakip, sonKargoTarihi: s.sonKargoTarihi, kalanSaat }
            : asama === 'kargoya-hazir'
              ? { durum: 'etiket-hazir', etiket: s.kargoTakip ? `Etiket hazır · ${s.kargoTakip}` : 'Paket hazır', renk: kalanSaat !== undefined && kalanSaat <= 24 ? 'turuncu' : 'altin', firma: s.kargoFirma, takipNo: s.kargoTakip, sonKargoTarihi: s.sonKargoTarihi, kalanSaat }
              : s.durum === 'onay-bekliyor'
                ? { durum: 'bekliyor', etiket: 'Kanal onayı bekliyor', renk: 'gri' }
                : { durum: 'hazirlanacak', etiket: kalanSaat !== undefined && kalanSaat <= 24 ? `Bugün kargola (${Math.max(0, kalanSaat)} sa)` : 'Hazırlanacak', renk: 'turuncu', firma: s.kargoFirma, takipNo: s.kargoTakip, sonKargoTarihi: s.sonKargoTarihi, kalanSaat };

    const iade: SiparisMerkeziKaydi['iade'] = iadeBekleyenSayi > 0
      ? { durum: 'kontrol-bekliyor', etiket: teslimAlinmadi ? 'Teslim alınmadı · kargo size geri dönüyor' : `${iadeBekleyenSayi} kalem iade kontrolü bekliyor`, renk: 'turuncu', bekleyenKalemler: iadeBekleyenSayi }
      : s.kalemler.some((k) => k.stok === 'geri-alindi' && (k.durum === 'iade' || k.durum === 'teslim-edilemedi'))
        ? { durum: 'stoga-eklendi', etiket: 'İade stoğa eklendi', renk: 'yesil', bekleyenKalemler: 0 }
        : s.kalemler.some((k) => k.stok === 'hasarli')
          ? { durum: 'satilamaz', etiket: 'İade satılamaz ayrıldı', renk: 'gri', bekleyenKalemler: 0 }
          : s.durum === 'iade' || s.durum === 'teslim-edilemedi'
            ? { durum: 'tamamlandi', etiket: PY_DURUM_ADLARI[s.durum], renk: 'gri', bekleyenKalemler: 0 }
            : { durum: 'yok', renk: 'gri', bekleyenKalemler: 0 };

    const entegrasyon: SiparisMerkeziKaydi['entegrasyon'] = {
      ortam: apiDurumu,
      testSiparisi,
      etiket: testKaydi ? 'SIT Test Kaydı' : s.stokDisi ? 'Başlangıç Öncesi' : undefined,
      uyari: testKaydi
        ? `${KANALLAR[s.kanal]} şu an SIT/test ortamında çalışıyor; bu kayıt canlı satış, ortak stok veya fatura kuyruğuna katılmaz.`
        : s.stokDisi
          ? 'Sayım başlangıç zamanından önceki sipariş; ortak stoktan düşülmez.'
          : undefined,
    };

    const eksikIsler: { etiket: string; renk: RozetRenk }[] = [];
    const uyarilar: string[] = [];
    if (entegrasyon.uyari) uyarilar.push(entegrasyon.uyari);
    if (!testSiparisi) {
      if (stok.durum === 'eslesmeyen') {
        eksikIsler.push({ etiket: 'Ürün eşleşmedi', renk: 'kirmizi' });
        uyarilar.push('Siparişte katalogla eşleşmeyen ürün var; hazırlığa geçmeden önce ürünü bağlayın.');
      }
      if (stok.durum === 'eksik') {
        eksikIsler.push({ etiket: 'Stok açığı', renk: 'kirmizi' });
        uyarilar.push('Depo stoğu yetersiz kaldığı için sipariş kaleminde açık oluştu.');
      }
      if (iadeBekleyenSayi > 0 && teslimAlinmadi) {
        eksikIsler.push({ etiket: 'Kargo geri dönüyor', renk: 'turuncu' });
        uyarilar.push('Müşteri kargoyu teslim almadı; paket size geri gönderiliyor. Paket elinize ulaşınca açıp kontrol edin ve “satılabilir” ya da “satılamaz” işaretleyin: satılabilirse stok geri eklenir.');
      } else if (iadeBekleyenSayi > 0) {
        eksikIsler.push({ etiket: 'İade kontrolü', renk: 'turuncu' });
        uyarilar.push('İade gelen paketi kontrol edip stoğa eklenip eklenmeyeceğini onaylayın.');
      }
      if (kargoGecikti) {
        eksikIsler.push({ etiket: 'Kargo gecikti!', renk: 'kirmizi' });
        uyarilar.push('Pazaryeri son kargoya verme süresi geçti; cezaya düşmemek için hemen işlem yapın.');
      } else if (kalanSaat !== undefined && kalanSaat <= 24) {
        eksikIsler.push({ etiket: `Son ${Math.max(0, kalanSaat)} saat`, renk: 'turuncu' });
      }
      if (s.durum === 'bolundu') {
        eksikIsler.push({ etiket: 'Paket bölündü', renk: 'turuncu' });
        uyarilar.push('Paket bölündü; güncel paketleri kontrol edin.');
      } else if (s.durum === 'bilinmiyor') {
        eksikIsler.push({ etiket: 'Durum kontrolü', renk: 'kirmizi' });
        uyarilar.push(`Tanınmayan kanal durumu (${s.hamDurum}); satıcı panelinden kontrol edin.`);
      } else if (asama === 'hazirlanacak') {
        eksikIsler.push({ etiket: 'Hazırlamaya başla', renk: 'turuncu' });
      } else if (asama === 'hazirlaniyor') {
        eksikIsler.push({ etiket: 'Kargo kodu bekleniyor', renk: 'altin' });
      } else if (asama === 'kargoya-hazir') {
        eksikIsler.push({ etiket: 'Etiket yazdır & kargola', renk: 'altin' });
      }
      if (fatura.asama === 'kesilecek') {
        eksikIsler.push({ etiket: 'Fatura kesilecek (1/3)', renk: asama === 'kargoda' || asama === 'tamamlandi' ? 'kirmizi' : 'turuncu' });
      } else if (fatura.asama === 'kaydedildi') {
        eksikIsler.push({ etiket: fatura.hataMesaji ? 'Fatura iletim hatası' : 'Kanala iletilecek (2/3)', renk: fatura.hataMesaji ? 'kirmizi' : 'turuncu' });
      }
      // Faturası kesilmiş ama satış gerçekleşmedi (teslim alınmadı / iptal / iade): resmî iptal ya da iade belgesi bekleniyor
      if (adayHaritasi.get(faturaAnahtari)?.iade?.belgeGerekli) {
        eksikIsler.push({ etiket: teslimAlinmadi ? 'Faturayı GİB’de iptal et' : 'İade/iptal belgesi gerekli', renk: 'kirmizi' });
        uyarilar.push(teslimAlinmadi
          ? 'Bu siparişe fatura kesilmiş ama müşteri kargoyu almadı. Faturayı GİB portalında iptal edin (süre kısadır) ve Faturalar ekranında iptal/belge kaydını yapın.'
          : 'Fatura kesildikten sonra sipariş iptal/iade oldu; Faturalar ekranında resmî belgeyi kaydedin.');
      }
    }

    let birincilIslem: BirincilIslem;
    let islemBekliyorMu = false;
    if (testSiparisi) {
      birincilIslem = { kod: 'incele', etiket: 'Test Kaydını İncele', aciklama: 'SIT / başlangıç öncesi kayıt canlı iş kuyruğuna dahil edilmez.', tur: 'bilgi', sekme: 'islemler' };
    } else if (stok.durum === 'eslesmeyen') {
      islemBekliyorMu = true;
      birincilIslem = { kod: 'urun-eslestir', etiket: 'Ürünü Eşleştir', aciklama: 'Hazırlama ve stok düşümü için pazaryeri kodunu katalog ürününe bağlayın.', tur: 'uyari', sekme: 'islemler', odak: 'eslestir' };
    } else if (stok.durum === 'eksik') {
      islemBekliyorMu = true;
      birincilIslem = { kod: 'stok-coz', etiket: 'Stok Açığını Tamamla', aciklama: 'Depo stoğunu düzeltip siparişin eksik stoğunu tamamlayın.', tur: 'uyari', sekme: 'islemler', odak: 'stok' };
    } else if (iadeBekleyenSayi > 0) {
      islemBekliyorMu = true;
      birincilIslem = teslimAlinmadi
        ? { kod: 'iade-kontrol', etiket: 'Geri Geleni Kontrol Et', aciklama: 'Müşteri kargoyu teslim almadı. Paket size dönünce ürünün satılabilir olup olmadığını işaretleyin.', tur: 'uyari', sekme: 'islemler', odak: 'iade' }
        : { kod: 'iade-kontrol', etiket: 'İade Kontrolü Yap', aciklama: 'İade gelen ürünün satılabilir olup olmadığını onaylayın.', tur: 'uyari', sekme: 'islemler', odak: 'iade' };
    } else if (s.durum === 'bolundu' || s.durum === 'bilinmiyor') {
      islemBekliyorMu = true;
      birincilIslem = { kod: 'kanal-kontrol', etiket: 'Kanal Durumunu Kontrol Et', aciklama: `${KANALLAR[s.kanal]} satıcı panelinden paket durumunu kontrol edin.`, tur: 'uyari', sekme: 'islemler', odak: 'kanal' };
    } else if (asama === 'hazirlanacak') {
      islemBekliyorMu = true;
      birincilIslem = s.kanal === 'trendyol'
        ? { kod: 'ty-toplama', etiket: 'Hazırlamaya Başla', aciklama: 'Trendyol’a “toplanıyor” bildirir; müşteri iptali kapanır ve kargo barkodu oluşur.', tur: 'birincil', sekme: 'islemler', odak: 'kanal' }
        : { kod: 'hb-paketle', etiket: 'Hazırlamaya Başla', aciklama: 'Hepsiburada’da paketi oluşturur ve kargo barkodu üretir.', tur: 'birincil', sekme: 'islemler', odak: 'kanal' };
    } else if (asama === 'hazirlaniyor') {
      islemBekliyorMu = true;
      birincilIslem = fatura.asama === 'kesilecek'
        ? { kod: 'fatura-kes', etiket: 'Faturayı Kes (1/3)', aciklama: 'Kargo barkodu oluşurken GİB faturasını kesip kaydedin.', tur: 'birincil', sekme: 'islemler', odak: 'fatura' }
        : { kod: 'etiket-yazdir', etiket: 'Kargo Barkodunu Kontrol Et', aciklama: 'Kargo takip numarası oluştuğunda etiketi yazdırıp kargoya verin.', tur: 'birincil', sekme: 'islemler', odak: 'kanal' };
    } else if (asama === 'kargoya-hazir') {
      islemBekliyorMu = true;
      birincilIslem = fatura.asama === 'kesilecek'
        ? { kod: 'etiket-ve-fatura', etiket: 'Etiket Yazdır & Fatura Kes', aciklama: 'Kargo barkodunu yazdırın ve GİB faturasını kaydedip kanala iletin.', tur: 'birincil', sekme: 'islemler', odak: 'kanal' }
        : { kod: 'etiket-yazdir', etiket: 'Kargo Etiketini Yazdır', aciklama: 'Etiketi kolinin dışına yapıştırıp kargo görevlisine teslim edin.', tur: 'birincil', sekme: 'islemler', odak: 'kanal' };
    } else if (fatura.asama === 'kesilecek') {
      islemBekliyorMu = true;
      birincilIslem = { kod: 'fatura-kes', etiket: 'Faturayı Kes (1/3)', aciklama: 'Sipariş gönderildi/teslim edildi ancak faturası henüz kaydedilmedi.', tur: 'uyari', sekme: 'islemler', odak: 'fatura' };
    } else if (fatura.asama === 'kaydedildi') {
      islemBekliyorMu = true;
      birincilIslem = {
        kod: 'fatura-ilet',
        etiket: fatura.hataMesaji ? 'Fatura İletimini Tekrarla (2/3)' : `Faturayı ${KANALLAR[s.kanal]}’a İlet (2/3)`,
        aciklama: fatura.hataMesaji ?? `Faturayı ${KANALLAR[s.kanal]}’a iletin veya satıcı panelinden yüklediyseniz işaretleyin.`,
        tur: fatura.hataMesaji ? 'uyari' : 'birincil',
        sekme: 'islemler',
        odak: 'fatura',
      };
    } else if (adayHaritasi.get(faturaAnahtari)?.iade?.belgeGerekli) {
      islemBekliyorMu = true;
      birincilIslem = {
        kod: 'fatura-kes',
        etiket: teslimAlinmadi ? 'Faturayı GİB’de İptal Et' : 'İade/İptal Belgesi Kaydet',
        aciklama: adayHaritasi.get(faturaAnahtari)!.iade!.aciklama,
        tur: 'uyari',
        sekme: 'islemler',
        odak: 'fatura',
      };
    } else {
      birincilIslem = {
        kod: asama === 'yeni' ? 'incele' : 'tamam',
        etiket: asama === 'yeni' ? 'Onay Bekleniyor' : 'Detayı Gör',
        aciklama: asama === 'yeni' ? `${KANALLAR[s.kanal]} ödeme onayı bekleniyor; şu an satıcı işlemi gerekmez.` : 'Sipariş, teslimat ve fatura süreci tamamlandı.',
        tur: 'ikincil',
        sekme: 'islemler',
      };
    }

    const kontrolGerekli = !testSiparisi && (
      stok.durum === 'eslesmeyen'
      || stok.durum === 'eksik'
      || iadeBekleyenSayi > 0
      || kargoGecikti
      || s.durum === 'bolundu'
      || s.durum === 'bilinmiyor'
      || fatura.hataMesaji !== undefined
    );

    const kalemler: SiparisKalemGorunumu[] = s.kalemler.map((k) => {
      const u = k.urunId ? urunHaritasi.get(k.urunId) : undefined;
      return {
        anahtar: k.anahtar,
        ad: u ? `${u.marka} ${u.kisaAd}` : k.ad,
        adet: k.adet,
        birimKurus: Math.round(k.tutar / Math.max(1, k.adet)),
        toplamKurus: k.tutar,
        gorsel: u?.gorseller?.[0]?.src,
        sku: k.stokKodu ?? u?.sku,
        barkod: k.barkod,
        urunId: k.urunId,
        eslesmeyen: !s.stokDisi && STOK_AKTIF.has(k.durum) && (!k.urunId || (k.stok === 'yok' && !u)),
        eksikStok: s.stokDisi ? 0 : (k.eksik ?? 0),
        iadeBekliyor: !s.stokDisi && kalemIadeBekliyor(k),
        durumAdi: PY_DURUM_ADLARI[k.durum],
      };
    });

    const ilkKalem = kalemler[0];
    const kalemOzeti = ilkKalem
      ? `${ilkKalem.adet}× ${ilkKalem.ad}${kalemler.length > 1 ? ` +${kalemler.length - 1} çeşit` : ''}`
      : '—';
    const zamanMs = Date.parse(s.tarih) || 0;
    const oncelikPuani = testSiparisi ? 0
      : (stok.durum === 'eslesmeyen' || stok.durum === 'eksik' || kargoGecikti ? 95 : 0)
        + (kalanSaat !== undefined && kalanSaat <= 24 ? 75 : 0)
        + (asama === 'hazirlanacak' || asama === 'hazirlaniyor' || asama === 'kargoya-hazir' ? 60 : 0)
        + (iadeBekleyenSayi > 0 ? 55 : 0)
        + (fatura.asama === 'kesilecek' || fatura.asama === 'kaydedildi' ? 40 : 0);

    sonuc.push({
      anahtar,
      kanal: s.kanal,
      kanalAdi: KANALLAR[s.kanal],
      no: s.siparisNo,
      paketNo: s.paketNo,
      tarih: s.tarih,
      zamanMs,
      musteriAdi: s.musteri || `${KANALLAR[s.kanal]} Müşterisi`,
      eposta: s.fatura?.eposta,
      konum: [s.ilce, s.il].filter(Boolean).join(' / '),
      adres: s.fatura?.adres,
      kalemOzeti,
      ilkGorsel: kalemler.find((k) => k.gorsel)?.gorsel,
      toplamAdet: s.kalemler.reduce((t, k) => t + k.adet, 0),
      tutarKurus: satisMi(s) ? satisTutari(s) : s.toplam,
      detayHref: '/yonetim/siparisler/pazaryeri/' + encodeURIComponent(s.id),
      paketleHref: !testSiparisi && ['hazirlanacak', 'hazirlaniyor', 'kargoya-hazir'].includes(asama) && stok.durum !== 'eslesmeyen' && stok.durum !== 'eksik'
        ? '/yonetim/siparisler/hazirlik/paketle?id=' + encodeURIComponent(s.id)
        : undefined,
      asama,
      asamaEtiketi: teslimAlinmadi ? 'Teslim alınmadı' : ASAMA_ADLARI[asama],
      asamaRenk: teslimAlinmadi ? 'turuncu' : ASAMA_RENKLERI[asama],
      hamDurumAdi: `${PY_DURUM_ADLARI[s.durum]}${toplamaBildirildi && s.hamDurum === 'Created' ? ' (Toplanıyor bildirildi)' : ''}`,
      adimlar: ilerlemeAdimlariOlustur(asama),
      odeme,
      stok,
      fatura,
      kargo,
      iade,
      entegrasyon,
      kazanc: pazaryeriKazancHesapla(s, magaza, finans, envanter, kdvBul, testSiparisi, pazaryeriSiparisleri),
      kalemler,
      eksikIsler,
      uyarilar,
      birincilIslem,
      islemBekliyorMu,
      kontrolGerekli,
      oncelikPuani,
      aramaMetni: [s.siparisNo, s.paketNo, s.musteri, s.il, s.ilce, s.kargoTakip, s.kargoFirma, ...s.kalemler.map((k) => `${k.ad} ${k.barkod ?? ''} ${k.stokKodu ?? ''}`)].filter(Boolean).join(' ').toLocaleLowerCase('tr-TR'),
      py: s,
      belgeler: [],
    });
  }

  return sonuc.sort((a, b) => b.zamanMs - a.zamanMs);
}

/** Sekme sayıları ve filtreleme için tek yardımcı */
export function siparisSekmeyeUyar(s: SiparisMerkeziKaydi, sekme: SiparisSekmesi): boolean {
  switch (sekme) {
    case 'islem':
      return s.islemBekliyorMu;
    case 'hazirlanacak':
      return !s.entegrasyon.testSiparisi && s.asama === 'hazirlanacak';
    case 'hazirlaniyor':
      return !s.entegrasyon.testSiparisi && s.asama === 'hazirlaniyor';
    case 'kargoya-hazir':
      return !s.entegrasyon.testSiparisi && s.asama === 'kargoya-hazir';
    case 'kargoda':
      return !s.entegrasyon.testSiparisi && s.asama === 'kargoda';
    case 'tamamlandi':
      return !s.entegrasyon.testSiparisi && s.asama === 'tamamlandi';
    case 'kontrol':
      return s.kontrolGerekli;
    case 'odeme-bekleyen':
      return s.asama === 'yeni' || s.odeme.durum === 'bekliyor' || s.odeme.durum === 'gecikti';
    case 'faturasiz':
      return s.fatura.asama === 'kesilecek' || s.fatura.asama === 'kaydedildi';
    case 'iptal':
      return s.asama === 'iptal-iade';
    case 'gercek':
      return !s.entegrasyon.testSiparisi;
    case 'tumu':
      return true;
  }
}
