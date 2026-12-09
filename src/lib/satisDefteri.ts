/**
 * SATIŞ DEFTERİ — üç kanalın (Web, Trendyol, Hepsiburada) bugüne kadarki bütün satışları tek çetelede.
 *
 * Tek hesap kaynağı: sipariş başına kâr `siparisMerkezi` içindeki webKazancHesapla / pazaryeriKazancHesapla ile
 * (sipariş ekranında görünenle aynı formül) hesaplanır; burada yalnız ürün satırlarına paylaştırılır.
 *
 *  • Satış fiyatı siparişin kendi kaydından gelir (ürünün bugünkü fiyatı değil) — fiyat değişse geçmiş satış değişmez.
 *  • Alış maliyeti satış anındaki maliyettir (finans.maliyetGecmisi) — maliyet değişse geçmiş kâr değişmez.
 *  • Net kâr KDV hariçtir: KDV hariç satış geliri − satılan ürün maliyeti − komisyon/kargo/hizmet (KDV hariç).
 *  • %1 stopaj kârdan DÜŞÜLMEZ (vergiden mahsup edilir); yalnız hakedişi azaltır, ayrı sütunda gösterilir.
 *  • Maliyeti veya kesintisi bilinmeyen satırda kâr uydurulmaz: durum "eksik", kâr boş kalır.
 *  • Tutarlar kuruş (tam sayı). Sipariş toplamları satırlara kalan-kuruş yöntemiyle dağıtılır; satırların toplamı siparişe eşittir.
 */
import { paylastir } from './paylastir';
import { finansGunu, gonderiPaketlemesi, hbKayitGunu, hbKayitlariBul, maliyetBul, paketlemeBul, posMaliyeti, type Finans, type MaliyetSonucu, type TrendyolSatiri, tyEkstreBul } from './finans';
import { kdvBulucu } from './faturaMerkezi';
import { hbGrubu } from './hepsiburadaFinans';
import { kargoTahmini, tyHizmetBedeli, tyKargoKalemi } from './kargoTarife';
import { kargoKodu } from './hepsiburadaTarife';
import { KANALLAR, SATIS_DURUMLARI, satisMi, testKaydiMi, type EnvanterAyarlari, type Kanal, type PazaryeriSiparisi } from './pazaryeri';
import { pazaryeriApiDurumu } from './pazaryeriApi';
import type { Magaza, Siparis } from './sema';
import { IADE_ISLEMI, iadeEdildi } from './siparisAkisi';
import { pazaryeriKazancHesapla, webKazancHesapla, webPosKesintisi, type SiparisKazancOzeti } from './siparisMerkezi';
import { parcalardanSatir } from './trendyolFinans';

const kargoTahmini_ = kargoTahmini;
/** KDV hariç kargo/hizmet tutarına %20 KDV ekler (tahminlerin kesinti görünümü) */
const dahilYap = (net?: number) => (net === undefined ? undefined : net + Math.round(net / 5));
/** Gönderinin paketlemesi (sipariş düzeltmesi varsa o), KDV dahil ve hariç; tutar yoksa undefined */
function paketlemeTutari(f: Finans, kalemler: { urunId?: string; adet: number }[], anMs: number, anahtar?: string) {
  const elle = anahtar ? f.siparisPaketleme?.[anahtar] : undefined;
  const t = elle ? { tutar: elle.tutar } : gonderiPaketlemesi(kalemler.map((k) => ({ tutar: paketlemeBul(f, k.urunId, anMs).tutar, adet: k.adet })));
  if (!t.tutar) return undefined;
  return { dahil: t.tutar, net: Math.round((t.tutar * 100) / (100 + (f.onMuhasebe.paketlemeKdvOrani ?? 20))) };
}

export type DefterKanali = 'web' | Kanal;
export const DEFTER_KANAL_ADLARI: Record<DefterKanali, string> = { web: 'Web sitesi', ...KANALLAR };
export type DefterDurumu = 'kesin' | 'tahmini' | 'eksik';
export const DEFTER_DURUM_ADLARI: Record<DefterDurumu, string> = {
  kesin: 'Kesinleşti (ekstre)',
  tahmini: 'Tahmini',
  eksik: 'Eksik bilgi',
};

export type DefterSatiri = {
  /** Sipariş/paket + satır sırası; aynı satır iki kez sayılmaz */
  anahtar: string;
  /**
   * satis: satış günündeki satış · iade: iade/iptal günündeki ters kayıt (satışın aynısı, eksi işaretli) ·
   * iade-kaybi: iade gününde geri alınmayan kargo/kesinti ve hasarlı ürün zararı (QA-01 P1-02)
   */
  tur: 'satis' | 'iade' | 'iade-kaybi';
  kanal: DefterKanali;
  siparisNo: string;
  paketNo?: string;
  /** Satışın Türkiye günü (web: ödeme günü, pazaryeri: sipariş günü, iade kaybı: işlem günü) */
  gun: string;
  zamanMs: number;
  urunId?: string;
  urunAdi: string;
  adet: number;
  /** Ürünün KDV dahil birim satış fiyatı (kargo hariç, kuruş) */
  birimSatisFiyati: number;
  /** Kalem ürün satış toplamı (kargo hariç, KDV dahil, kuruş) */
  urunSatisTutari: number;
  /** Web siparişinde müşteriden tahsil edilen kargo payı (KDV dahil, kuruş) */
  kargoTahsilati: number;
  /** Müşterinin bu satır için ödediği toplam (KDV dahil, kuruş; web'de kargo payı dahil) */
  musteriOdedigi: number;
  /** Satıcının kendi bütçesinden karşıladığı indirim / kupon (kuruş) */
  saticiIndirimi: number;
  /** Pazaryerinin kendi bütçesinden karşıladığı kupon / indirim (kuruş) */
  kanalIndirimi: number;
  /** Satıcıya ait ekonomik satış bedeli (müşterinin ödediği + pazaryerinin karşıladığı indirim) */
  saticiGeliri: number;
  kdvOrani: number;
  kdvHaricGelir: number;
  birimMaliyet?: number;
  maliyet?: number;
  maliyetKaynagi: MaliyetSonucu['kaynak'] | 'iade';
  /** KDV dahil kesintiler (pazaryerinin kestiği / web'de tahmini kargo ve varsa POS) */
  komisyon: number;
  kargo: number;
  hizmet: number;
  /** Paketleme (koli, patpat, bant…) KDV dahil ve hariç; kesintiKdvHaric'in içindedir. Pazaryeri kesmez, hakedişi etkilemez. */
  paketleme?: number;
  paketlemeKdvHaric?: number;
  kesintiKdvHaric?: number;
  stopaj: number;
  hakedis?: number;
  netKar?: number;
  /** Ekstre gelmeden önceki ilk tahmini net kâr (kuruş) */
  ilkTahminiKar?: number;
  /** Gerçekleşen net kâr − ilk tahmini net kâr farkı (kuruş) */
  karFarki?: number;
  /** KDV hariç satış gelirine göre net kâr marjı (ör. 0.2505 = %25,05) */
  marj?: number;
  /** KDV dahil satıcı satış bedeline göre net kâr oranı (ör. 0.2088 = %20,88) */
  ciroMarji?: number;
  /** Kargo kesintisi henüz faturada kesinleşmeyip tarifeden tahmin edildi mi */
  kargoTahmini?: boolean;
  /** Trendyol platform hizmet bedeli ekstrede yok, tarifeden tahmin (KDV'si kesin indirilecek KDV sayılmaz) */
  hizmetTahmini?: boolean;
  /**
   * Bir ürünün paketleme maliyeti girilmemiş: kâr 0 TL paketlemeyle hesaplandı, KESİN kâra sayılmaz (tahmini kârda kalır).
   * `durum` alanı ekstre/hakediş durumudur ve buna göre değişmez (hakediş ve KDV hesabı onu kullanır).
   */
  paketlemeEksik?: boolean;
  durum: DefterDurumu;
  not?: string;
};

export type UrunKarlilik = {
  anahtar: string;
  urunId?: string;
  urunAdi: string;
  adet: number;
  /** Kârı eksiksiz hesaplanabilen satış adedi */
  karliAdet: number;
  karliSatir: number;
  siparis: number;
  urunSatisTutari: number;
  musteriOdedigi: number;
  saticiGeliri: number;
  kdvHaricGelir: number;
  maliyet: number;
  kesintiKdvHaric: number;
  komisyon: number;
  kargo: number;
  hizmet: number;
  /** Paketleme, KDV dahil */
  paketleme: number;
  stopaj: number;
  /** Yalnız kârı hesaplanabilen satırların toplamı */
  netKar: number;
  /** Kârı hesaplanabilen satırların KDV hariç geliri (marj paydası) */
  karliGelir: number;
  /** Kârı hesaplanabilen satırların KDV dahil satıcı geliri (ciro kâr oranı paydası) */
  karliSaticiGeliri: number;
  eksikSatir: number;
  tahminiSatir: number;
  /** Ürünün hiçbir satırında maliyet/komisyon tam değilse true (sahte 0 TL kâr gösterilmemesi için) */
  tumSatirlarEksik: boolean;
  kanallar: Partial<Record<DefterKanali, number>>;
  marj?: number;
  ciroMarji?: number;
  ortalamaFiyat: number;
  adetBasiKar?: number;
};

export type DefterToplami = Omit<
  UrunKarlilik,
  'anahtar' | 'urunId' | 'urunAdi' | 'kanallar' | 'ortalamaFiyat' | 'adetBasiKar' | 'tumSatirlarEksik'
> & {
  satir: number;
  kesinKar: number;
  tahminiKar: number;
  eksikGelir: number;
  karliMaliyet: number;
  karliKesinti: number;
  /** karliKesinti'nin KDV hariç kırılımı; dördünün toplamı her zaman karliKesinti'ye eşittir */
  karliKomisyon: number;
  karliKargo: number;
  karliHizmet: number;
  karliPaketleme: number;
};

export type DefterGirdisi = {
  webSiparisleri: Siparis[];
  pazaryeriSiparisleri: PazaryeriSiparisi[];
  magaza: Magaza;
  finans: Finans;
  envanter?: EnvanterAyarlari;
  bas?: string;
  son?: string;
  kanal?: DefterKanali;
  kanalDurumuBul?: (k: Kanal) => string;
};

export { paylastir };

const durumBelirle = (k: SiparisKazancOzeti, maliyetEksik: boolean): DefterDurumu =>
  maliyetEksik || k.kesintiKdvHaric === undefined || k.kdvHaricGelir === undefined
    ? 'eksik'
    : k.kaynak === 'kesinlesen-ekstre' && !k.kargoTahmini
      ? 'kesin'
      : 'tahmini';

type HamKalem = {
  urunId?: string;
  ad: string;
  adet: number;
  musteri: number;
  satici: number;
  saticiIndirimi: number;
  kanalIndirimi: number;
  kdvOrani?: number;
  parcalar?: { urunId: string; adet: number }[];
};

function satirlaraBol(
  kanal: DefterKanali,
  anahtarOnek: string,
  siparisNo: string,
  paketNo: string | undefined,
  zamanMs: number,
  kalemler: HamKalem[],
  kz: SiparisKazancOzeti,
  f: Finans,
  kdvBul: (id?: string) => number,
  ekMusteri = 0,
): DefterSatiri[] {
  const agirlik = kalemler.map((k) => k.satici);
  const kalemKdvleri = kalemler.map((k) => k.kdvOrani ?? kdvBul(k.urunId ?? k.parcalar?.[0]?.urunId));
  // Karma KDV'li siparişlerde her satır kendi KDV oranıyla ağırlıklandırılır; toplam kz.kdvHaricGelir kuruşu kuruşuna korunur
  const kdvHaricAgirlik = kalemler.map((k, i) => Math.max(0, Math.round((k.satici * 100) / (100 + kalemKdvleri[i]!))));
  const gelir = paylastir(kz.kdvHaricGelir ?? 0, kdvHaricAgirlik);
  const kesinti = kz.kesintiKdvHaric === undefined ? undefined : paylastir(kz.kesintiKdvHaric, agirlik);
  const komisyon = paylastir(kz.komisyon ?? 0, agirlik);
  const kargo = paylastir(kz.kargoKesintisi ?? 0, agirlik);
  const hizmet = paylastir(kz.hizmetKesintisi ?? 0, agirlik);
  const paketleme = paylastir(kz.paketleme ?? 0, agirlik);
  const paketlemeH = paylastir(kz.paketlemeKdvHaric ?? 0, agirlik);
  const stopaj = paylastir(kz.stopaj ?? 0, agirlik);
  const hakedis = kz.beklenenHakedis === undefined ? undefined : paylastir(kz.beklenenHakedis, agirlik);
  const ilkTahmini = kz.ilkTahminiNetKar === undefined ? undefined : paylastir(kz.ilkTahminiNetKar, agirlik);
  const ekMusteriPay = paylastir(ekMusteri, agirlik);
  const gun = finansGunu(zamanMs);

  return kalemler.map((k, i) => {
    let maliyet: number | undefined = 0;
    let kaynak: MaliyetSonucu['kaynak'] = 'satis-ani';
    const parcalar = k.parcalar?.length
      ? k.parcalar.map((p) => ({ urunId: p.urunId, adet: p.adet * k.adet }))
      : [{ urunId: k.urunId, adet: k.adet }];
    for (const p of parcalar) {
      const m = maliyetBul(f, p.urunId, zamanMs);
      if (m.maliyet === undefined) {
        maliyet = undefined;
        kaynak = 'eksik';
        break;
      }
      maliyet += m.maliyet * p.adet;
    }
    const durum = durumBelirle(kz, maliyet === undefined);
    const kesintiH = kesinti?.[i];
    const netKar = durum === 'eksik' ? undefined : gelir[i]! - (kesintiH ?? 0) - maliyet!;
    const saticiSatir = k.satici + ekMusteriPay[i]!;
    const ilkKar = ilkTahmini?.[i];
    const karFarki = durum === 'kesin' && netKar !== undefined && ilkKar !== undefined ? netKar - ilkKar : undefined;
    return {
      anahtar: `${anahtarOnek}:${i}`,
      tur: 'satis',
      kanal,
      siparisNo,
      ...(paketNo ? { paketNo } : {}),
      gun,
      zamanMs,
      urunId: k.urunId,
      urunAdi: k.ad,
      adet: k.adet,
      birimSatisFiyati: k.adet > 0 ? Math.round(k.musteri / k.adet) : 0,
      urunSatisTutari: k.musteri,
      kargoTahsilati: ekMusteriPay[i]!,
      musteriOdedigi: k.musteri + ekMusteriPay[i]!,
      saticiIndirimi: k.saticiIndirimi,
      kanalIndirimi: k.kanalIndirimi,
      saticiGeliri: saticiSatir,
      kdvOrani: kalemKdvleri[i]!,
      kdvHaricGelir: gelir[i]!,
      birimMaliyet: maliyet === undefined ? undefined : Math.round(maliyet / k.adet),
      maliyet,
      maliyetKaynagi: kaynak,
      komisyon: komisyon[i]!,
      kargo: kargo[i]!,
      hizmet: hizmet[i]!,
      ...(kz.paketleme !== undefined ? { paketleme: paketleme[i]!, paketlemeKdvHaric: paketlemeH[i]! } : {}),
      kesintiKdvHaric: kesintiH,
      stopaj: stopaj[i]!,
      hakedis: hakedis?.[i],
      netKar,
      ...(ilkKar !== undefined ? { ilkTahminiKar: ilkKar } : {}),
      ...(karFarki !== undefined ? { karFarki } : {}),
      marj: netKar !== undefined && gelir[i]! > 0 ? netKar / gelir[i]! : undefined,
      ciroMarji: netKar !== undefined && saticiSatir > 0 ? netKar / saticiSatir : undefined,
      ...(kz.kargoTahmini ? { kargoTahmini: true } : {}),
      ...(kz.hizmetTahmini ? { hizmetTahmini: true } : {}),
      ...(kz.paketlemeEksik ? { paketlemeEksik: true } : {}),
      durum,
      not: [
        durum === 'eksik' ? (kz.eksikNeden ?? 'Eksik bilgi') : undefined,
        kz.kargoTahmini ? 'Komisyon kesinleşti; kargo faturası bekleniyor (tarife tahmini)' : undefined,
        !kz.kargoTahmini && kz.kaynak === 'tahmini-tarife' ? 'Ekstre gelene kadar tarife ile tahmini' : undefined,
        kz.kaynak === 'web-hesabi' ? kz.not : undefined,
        kz.kaynak !== 'web-hesabi' && kz.paketlemeEksik ? 'Paketleme maliyeti girilmemiş ürün var' : undefined,
        kz.kaynak !== 'web-hesabi' && kz.hizmetTahmini ? 'Trendyol hizmet bedeli tahmini' : undefined,
      ]
        .filter(Boolean)
        .join(' · ') || undefined,
    } satisfies DefterSatiri;
  });
}

/**
 * İade/iptal edilen satışın ters kaydı (QA-01 P1-02): satış kendi gününde silinmeden kalır, iade gününde aynı tutarlar
 * eksi işaretle yazılır. Satış + ters kayıt = 0; asıl zarar ayrı "iade-kaybi" satırındadır. Eksik satışın tersi de eksiktir.
 */
function tersKayit(r: DefterSatiri, zamanMs: number): DefterSatiri {
  const eksi = (x?: number) => (x === undefined ? undefined : -x);
  const { ilkTahminiKar: _ilk, karFarki: _fark, ...kalan } = r;
  return {
    ...kalan,
    anahtar: r.anahtar + ':iade',
    tur: 'iade',
    gun: finansGunu(zamanMs),
    zamanMs,
    adet: -r.adet,
    urunSatisTutari: -r.urunSatisTutari,
    kargoTahsilati: -r.kargoTahsilati,
    musteriOdedigi: -r.musteriOdedigi,
    saticiIndirimi: -r.saticiIndirimi,
    kanalIndirimi: -r.kanalIndirimi,
    saticiGeliri: -r.saticiGeliri,
    kdvHaricGelir: -r.kdvHaricGelir,
    maliyet: eksi(r.maliyet),
    komisyon: -r.komisyon,
    kargo: -r.kargo,
    hizmet: -r.hizmet,
    // Tüketilen ambalaj geri kazanılmış sayılmaz: paketleme ters kayda girmez, iadede gider olarak kalır
    paketleme: 0,
    paketlemeKdvHaric: 0,
    kesintiKdvHaric: r.kesintiKdvHaric === undefined ? undefined : -(r.kesintiKdvHaric - (r.paketlemeKdvHaric ?? 0)),
    stopaj: -r.stopaj,
    hakedis: eksi(r.hakedis),
    netKar: r.netKar === undefined ? undefined : -(r.netKar + (r.paketlemeKdvHaric ?? 0)),
    not: `İade/iptal: ${r.gun.split('-').reverse().join('.')} tarihli satışın ters kaydı (ürün stoğa döndü)` + (r.durum === 'eksik' && r.not ? ' · ' + r.not : ''),
  };
}

/**
 * Çok adetli kalemde kısmi iade ters kaydı (QA-01 P1-02 / T11): ör. 3 adetten 1'i iade edildiğinde orijinal +3 satışı
 * satış gününde korunur, iade gününde −1 adetlik orantılı ters kayıt yazılır; net miktar 2 adet olur ve döküm denklemi bozulmaz.
 */
function kismiTersKayit(r: DefterSatiri, iadeAdet: number, zamanMs: number, onceki = 0, kimlik?: string): DefterSatiri {
  if (iadeAdet >= r.adet) return tersKayit(r, zamanMs);
  // Birden çok kısmi iadede kuruş kaybolmasın: pay, önceki iadelerle birlikte yuvarlanmış toplamın farkıdır
  const pay = (v: number) => Math.round((v * (onceki + iadeAdet)) / r.adet) - Math.round((v * onceki) / r.adet);
  const urunIade = pay(r.urunSatisTutari);
  const saticiInd = pay(r.saticiIndirimi);
  const kanalInd = pay(r.kanalIndirimi);
  const saticiIade = urunIade + kanalInd;
  const kdvHaricIade = Math.round((saticiIade * 100) / (100 + r.kdvOrani));
  const maliyetIade = r.maliyet === undefined ? undefined : pay(r.maliyet);
  const komisyonIade = r.kanal === 'web' ? 0 : pay(r.komisyon);
  const kesintiHaricIade = r.kesintiKdvHaric === undefined ? undefined : (r.kanal === 'web' ? 0 : Math.round((komisyonIade * 100) / 120));
  const stopajIade = pay(r.stopaj);
  const hakedisIade = r.hakedis === undefined ? undefined : saticiIade - komisyonIade - stopajIade;
  const netKar = r.durum === 'eksik' || maliyetIade === undefined || kesintiHaricIade === undefined
    ? undefined
    : -kdvHaricIade + maliyetIade + kesintiHaricIade;
  const { ilkTahminiKar: _ilk, karFarki: _fark, ...kalan } = r;
  return {
    ...kalan,
    anahtar: `${r.anahtar}:kismi-iade:${kimlik ?? iadeAdet}`,
    tur: 'iade',
    gun: finansGunu(zamanMs),
    zamanMs,
    adet: -iadeAdet,
    urunSatisTutari: -urunIade,
    kargoTahsilati: 0,
    musteriOdedigi: -urunIade,
    saticiIndirimi: -saticiInd,
    kanalIndirimi: -kanalInd,
    saticiGeliri: -saticiIade,
    kdvHaricGelir: -kdvHaricIade,
    maliyet: maliyetIade === undefined ? undefined : -maliyetIade,
    komisyon: -komisyonIade,
    kargo: 0,
    hizmet: 0,
    paketleme: 0,
    paketlemeKdvHaric: 0,
    kesintiKdvHaric: kesintiHaricIade === undefined ? undefined : -kesintiHaricIade,
    stopaj: -stopajIade,
    hakedis: hakedisIade === undefined ? undefined : -hakedisIade,
    netKar,
    marj: netKar !== undefined && kdvHaricIade > 0 ? netKar / kdvHaricIade : undefined,
    ciroMarji: netKar !== undefined && saticiIade > 0 ? netKar / saticiIade : undefined,
    not: `Kısmi iade (${iadeAdet}/${r.adet} adet): ${r.gun.split('-').reverse().join('.')} tarihli satışın orantılı ters kaydı`,
  };
}

type KismiIade = { id?: string; adet: number; ms: number; hasarli: boolean };
/** Kalemin kısmi iadeleri: kayıtlı hareketler, yoksa eski tek alan (iadeAdet/iadeTarihi). Toplam satılan adedi aşamaz. */
function kismiIadeler(k: { adet: number; iadeAdet?: number; iadeTarihi?: string; iadeler?: { id: string; tarih: string; adet: number; karar: string }[] }, yedekTarih: string): KismiIade[] {
  const ham = k.iadeler?.length
    ? k.iadeler.map((x) => ({ id: x.id, adet: x.adet, ms: Date.parse(x.tarih), hasarli: x.karar === 'hasarli' }))
    : (k.iadeAdet ?? 0) > 0 ? [{ adet: k.iadeAdet!, ms: Date.parse(k.iadeTarihi ?? yedekTarih), hasarli: false }] : [];
  let kalan = k.adet;
  return ham.filter((x) => !Number.isNaN(x.ms)).sort((a, b) => a.ms - b.ms).flatMap((x) => {
    const adet = Math.min(kalan, Math.max(0, x.adet));
    kalan -= adet;
    return adet ? [{ ...x, adet }] : [];
  });
}
/** Hasarlı dönen kısmi iadede ürünün alış maliyeti gerçek zarardır: iade gününde ayrı "iade kaybı" satırı. */
function hasarliKayip(r: DefterSatiri, x: KismiIade, sira: number): DefterSatiri | undefined {
  if (!x.hasarli || r.birimMaliyet === undefined || r.maliyet === undefined) return undefined;
  const maliyet = Math.round((r.maliyet * x.adet) / r.adet);
  const { ilkTahminiKar: _ilk, karFarki: _fark, marj: _m, ciroMarji: _c, ...kalan } = r;
  return {
    ...kalan, anahtar: `${r.anahtar}:hasarli:${x.id ?? sira}`, tur: 'iade-kaybi', gun: finansGunu(x.ms), zamanMs: x.ms, adet: 0, birimSatisFiyati: 0,
    urunSatisTutari: 0, kargoTahsilati: 0, musteriOdedigi: 0, saticiIndirimi: 0, kanalIndirimi: 0, saticiGeliri: 0, kdvHaricGelir: 0,
    maliyet, maliyetKaynagi: 'iade', komisyon: 0, kargo: 0, hizmet: 0, paketleme: 0, paketlemeKdvHaric: 0, kesintiKdvHaric: 0, stopaj: 0, hakedis: 0, netKar: -maliyet,
    durum: 'kesin', not: `Kısmi iadede ${x.adet} adet satılamaz ayrıldı; alış maliyeti zarar yazıldı`,
  };
}
/**
 * Kısmi iadenin dönüş kargosu (03.12.2026): giden kargo, paketleme ve hizmet bedeli satışta kalır; dönüş kargosu ayrı zarar
 * satırıdır. Trendyol kargo faturası detayında "İade Kargo Bedeli" varsa o (kesin), yoksa iade edilen adetlerin desisiyle
 * tarifeden tahmin (web ve pazaryeri). Desi yoksa satır yazılmaz (sahte tutar üretilmez).
 */
function donusKargoSatiri(
  r: DefterSatiri, f: Finans, kanal: DefterKanali, siparisNo: string, firma: string | undefined, iadeler: KismiIade[], birimDesi: number | undefined,
): DefterSatiri | undefined {
  if (!iadeler.length) return undefined;
  const ms = Math.max(...iadeler.map((x) => x.ms));
  const adet = iadeler.reduce((t, x) => t + x.adet, 0);
  const fatura = kanal === 'trendyol' ? tyKargoKalemi(f, siparisNo, 'iade') : undefined;
  const net = fatura?.net ?? (birimDesi === undefined ? undefined
    : kargoTahmini_({ kanal, firma, desi: Math.max(1, birimDesi * adet), gun: r.gun }).net);
  if (net === undefined) return undefined;
  const dahil = fatura?.dahil ?? dahilYap(net)!;
  const { ilkTahminiKar: _ilk, karFarki: _fark, marj: _m, ciroMarji: _c, paketleme: _p, paketlemeKdvHaric: _ph, ...kalan } = r;
  return {
    ...kalan, anahtar: `${r.anahtar}:donus-kargo`, tur: 'iade-kaybi', gun: finansGunu(ms), zamanMs: ms, adet: 0, birimSatisFiyati: 0,
    urunSatisTutari: 0, kargoTahsilati: 0, musteriOdedigi: 0, saticiIndirimi: 0, kanalIndirimi: 0, saticiGeliri: 0, kdvHaricGelir: 0,
    maliyet: 0, maliyetKaynagi: 'iade', komisyon: 0, kargo: dahil, hizmet: 0, kesintiKdvHaric: net, stopaj: 0, hakedis: kanal === 'web' ? 0 : -dahil,
    netKar: -net, ...(fatura ? {} : { kargoTahmini: true }), durum: fatura ? 'kesin' : 'tahmini',
    not: `Kısmi iade (${adet} adet) dönüş kargosu${fatura ? ', Trendyol kargo faturasından' : ', tarifeden tahmini'}`,
  };
}

/** Kalemin kısmi iade hareketlerini defter satırına çevirir (aralık süzgeci çağıranda) */
function kismiIadeSatirlari(r: DefterSatiri, iadeler: KismiIade[]): DefterSatiri[] {
  let onceki = 0;
  return iadeler.flatMap((x, i) => {
    const satir = kismiTersKayit(r, x.adet, x.ms, onceki, x.id);
    onceki += x.adet;
    const kayip = hasarliKayip(r, x, i);
    return kayip ? [satir, kayip] : [satir];
  });
}

/** Trendyol iade hareket türleri (cari ekstre) */
const TY_IADE_TURLERI = new Set(['Return', 'ManualRefund', 'ManualRefundCancel']);
/** İade/iptalin gerçekleştiği an: sipariş geçmişindeki iade/iptal kaydı, yoksa ekstredeki iade hareketi, yoksa sipariş anı */
function iadeAni(s: PazaryeriSiparisi, e?: TrendyolSatiri, hbGun?: string): number {
  const kayit = [...s.gecmis].reverse().find((x) => x.durum === 'iade' || x.durum === 'iptal' || x.durum === 'teslim-edilemedi');
  const ms = kayit ? Date.parse(kayit.tarih) : NaN;
  if (Number.isFinite(ms)) return ms;
  const iadeParcalari = Object.values(e?.parcalar ?? {}).filter((p) => p.tur && TY_IADE_TURLERI.has(p.tur));
  if (iadeParcalari.length) return Math.max(...iadeParcalari.map((p) => p.tarih));
  if (e && e.iade > 0 && !e.parcalar) {
    const gunMs = Date.parse(e.tarih + 'T12:00:00+03:00');
    if (Number.isFinite(gunMs)) return gunMs;
  }
  if (hbGun) {
    const gunMs = Date.parse(hbGun + 'T12:00:00+03:00');
    if (Number.isFinite(gunMs)) return gunMs;
  }
  return Date.parse(s.tarih);
}
/** İade edilen paketin "iade olmasaydı" görünümü: satış satırı bu görünümle (satış anı değerleriyle) hesaplanır */
const satisGorunumu = (s: PazaryeriSiparisi): PazaryeriSiparisi => ({
  ...s,
  durum: 'teslim-edildi',
  kalemler: s.kalemler.map((k) => (SATIS_DURUMLARI.has(k.durum) ? k : { ...k, durum: 'teslim-edildi' })),
});

/** Bütün kanalların satış satırları (seçilen tarih aralığı ve kanal; satış/işlem gününe göre). En yeni üstte. */
export function satisDefteri(g: DefterGirdisi): DefterSatiri[] {
  const { finans: f, envanter, magaza } = g;
  const kdvBul = kdvBulucu(f, envanter);
  const durumBul = g.kanalDurumuBul ?? pazaryeriApiDurumu;
  const kargoFirmasi = f.onMuhasebe.webKargoFirmasi || f.hbAyar.kargoFirmasi || 'aras';
  const aralikta = (gun: string) => (!g.bas || gun >= g.bas) && (!g.son || gun <= g.son);
  const satirlar: DefterSatiri[] = [];
  const gorulenWeb = new Set<string>();
  // Test (SIT) kaydı kalıcı işaretlidir: bağlantı sonradan canlıya çevrilse de ciroya, kâra ve vergiye girmez (QA02-006)
  const paketler = [...new Map(g.pazaryeriSiparisleri.filter((s) => !testKaydiMi(s)).map((s) => [s.kanal + ':' + (s.paketNo ?? s.id), s])).values()];

  /** Web siparişinin satış satırları (satış anı fiyatı, maliyeti ve tahmini kargo ile) */
  const webSatisSatirlari = (s: Siparis, zaman: number) => {
    const kz = webKazancHesapla(s, f, kdvBul, kargoFirmasi, false);
    const toplamBrutIndirim = Math.round((s.kampanyaIndirimi + s.setIndirimi + s.sepetIndirimi) * 100);
    const kalemPaylari = paylastir(toplamBrutIndirim, s.kalemler.map((k) => Math.round(k.toplam * 100)));
    const kalemler: HamKalem[] = s.kalemler.map((k, idx) => ({
      urunId: k.tip === 'urun' ? k.id : undefined,
      ad: k.ad,
      adet: k.adet,
      musteri: Math.round(k.toplam * 100),
      satici: Math.round(k.toplam * 100),
      saticiIndirimi: kalemPaylari[idx] ?? 0,
      kanalIndirimi: 0,
      parcalar: k.tip === 'set' ? k.parcalar : undefined,
    }));
    return satirlaraBol('web', `web:${s.no}`, s.no, undefined, zaman, kalemler, kz, f, kdvBul, Math.round(s.kargo * 100));
  };

  if (!g.kanal || g.kanal === 'web') {
    for (const s of g.webSiparisleri) {
      if (s.paytr?.test || gorulenWeb.has(s.no)) continue;
      gorulenWeb.add(s.no);
      const odeme = s.gecmis.find((x) => x.durum === 'odendi');
      const iptalVeyaIade = s.durum === 'iptal' || iadeEdildi(s);
      const odendi = s.paytr ? s.paytr.sonuc === 'odendi' : Boolean(odeme || (!iptalVeyaIade && s.durum !== 'odeme-bekliyor'));
      if (!odendi) continue;

      if (iptalVeyaIade) {
        // Kargoya çıktıktan sonra iade/iptal edilen web siparişlerinde gidiş kargo maliyeti gerçek zarardır
        const kargolandi = iadeEdildi(s) || Boolean(s.kargoTakip) || s.gecmis.some((x) => x.durum === 'kargoda');
        if (!kargolandi) continue;
        const iadeKaydi = [...s.gecmis].reverse().find((x) => x.islem === IADE_ISLEMI || x.durum === 'iptal');
        const iadeZamani = Date.parse(iadeKaydi?.tarih ?? s.tarih);
        if (Number.isNaN(iadeZamani)) continue;
        // Kargolanmış (satılmış) sipariş: satış kendi gününde kalır, iade gününde ters kaydı yazılır (QA-01 P1-02)
        const satisZamani = Date.parse(odeme?.tarih ?? s.tarih);
        if (!Number.isNaN(satisZamani)) {
          const gorunum: Siparis = { ...s, durum: 'teslim-edildi', gecmis: s.gecmis.filter((x) => x.islem !== IADE_ISLEMI && x.durum !== 'iptal') };
          const satis = webSatisSatirlari(gorunum, satisZamani);
          if (aralikta(finansGunu(satisZamani))) satirlar.push(...satis);
          if (aralikta(finansGunu(iadeZamani))) satirlar.push(...satis.map((r) => tersKayit(r, iadeZamani)));
        }
        if (!aralikta(finansGunu(iadeZamani))) continue;
        let desi = 0;
        let desiEksik = false;
        for (const k of s.kalemler) {
          if (k.tip === 'set') {
            for (const p of k.parcalar) {
              const d = f.hbUrunler[p.urunId]?.desi;
              if (d === undefined) desiEksik = true;
              else desi += d * p.adet * k.adet;
            }
          } else {
            const d = f.hbUrunler[k.id]?.desi;
            if (d === undefined) desiEksik = true;
            else desi += d * k.adet;
          }
        }
        const satisGunu = !Number.isNaN(satisZamani) ? finansGunu(satisZamani) : finansGunu(iadeZamani);
        const kargoNet = desiEksik ? undefined : kargoTahmini({ kanal: 'web', firma: kargoFirmasi, desi: Math.max(1, desi), gun: satisGunu }).net;
        if (!kargoNet) continue;
        // Web iade kargosunu satıcı öder (mesafeli satış sözleşmesi, iade kargosu maddesi): giden + dönüş, ikisi de tahmini.
        // Kartlı ödemede PayTR kesintisi iadede geri gelmez (kart iadesi tam tutardır): zarar olarak kalır.
        const ikiYonNet = kargoNet * 2;
        const kargoDahil = Math.round(ikiYonNet * 1.2);
        const posBrut = webPosKesintisi(s, f).tutar ?? 0;
        const posNet = posMaliyeti(posBrut, f.onMuhasebe.posVergi);
        const ilkKalem = s.kalemler[0];
        const ilkUrunId = ilkKalem?.tip === 'urun' ? ilkKalem.id : ilkKalem?.parcalar[0]?.urunId;
        satirlar.push({
          anahtar: `web:${s.no}:iade`,
          tur: 'iade-kaybi',
          kanal: 'web',
          siparisNo: s.no,
          gun: finansGunu(iadeZamani),
          zamanMs: iadeZamani,
          urunId: ilkUrunId,
          urunAdi: s.kalemler.map((k) => k.ad).join(', '),
          adet: 0,
          birimSatisFiyati: 0,
          urunSatisTutari: 0,
          kargoTahsilati: 0,
          musteriOdedigi: 0,
          saticiIndirimi: 0,
          kanalIndirimi: 0,
          saticiGeliri: 0,
          kdvOrani: kdvBul(ilkUrunId),
          kdvHaricGelir: 0,
          maliyet: 0,
          maliyetKaynagi: 'iade',
          komisyon: posBrut,
          kargo: kargoDahil,
          hizmet: 0,
          kesintiKdvHaric: ikiYonNet + posNet,
          stopaj: 0,
          hakedis: -kargoDahil - posBrut,
          netKar: -(ikiYonNet + posNet),
          kargoTahmini: true,
          durum: 'tahmini',
          not: 'Kargo sonrası web iadesi/iptali: ürün stoğa döndü; giden ve dönüş kargosu (tahmini, web kargo anlaşması yok)'
            + (posBrut ? ' ve geri alınmayan PayTR kesintisi' : '') + ' zarar olarak yazıldı',
        });
        continue;
      }

      const zaman = Date.parse(odeme?.tarih ?? s.tarih);
      if (Number.isNaN(zaman)) continue;
      const satis = webSatisSatirlari(s, zaman);
      if (aralikta(finansGunu(zaman))) satirlar.push(...satis);
      s.kalemler.forEach((k, idx) => {
        if (!satis[idx]) return;
        const iadeKaydi = [...s.gecmis].reverse().find((x) => x.islem === IADE_ISLEMI);
        const iadeler = kismiIadeler(k, iadeKaydi?.tarih ?? s.tarih);
        satirlar.push(...kismiIadeSatirlari(satis[idx]!, iadeler).filter((x) => aralikta(x.gun)));
        const urunId = k.tip === 'urun' ? k.id : k.parcalar[0]?.urunId;
        const donus = donusKargoSatiri(satis[idx]!, f, 'web', s.no, kargoFirmasi, iadeler, urunId ? f.hbUrunler[urunId]?.desi : undefined);
        if (donus && aralikta(donus.gun)) satirlar.push(donus);
      });
    }
  }

  /** Pazaryeri paketinin satış satırları; `fin` ve `grup` iade edilen siparişin "satış anı" görünümü için değiştirilebilir */
  const pazaryeriSatisSatirlari = (s: PazaryeriSiparisi, zaman: number, fin: Finans, grup: PazaryeriSiparisi[]) => {
    const kz = pazaryeriKazancHesapla(s, magaza, fin, envanter, kdvBul, false, grup);
    const kalemler: HamKalem[] = s.kalemler
      .filter((k) => SATIS_DURUMLARI.has(k.durum))
      .map((k) => {
        const u = k.urunId ? magaza.urunler.find((x) => x.id === k.urunId) : undefined;
        return {
          urunId: k.urunId,
          ad: u ? `${u.marka} ${u.kisaAd}` : k.ad,
          adet: k.adet,
          musteri: k.tutar,
          satici: k.tutar + (k.kanalIndirimi ?? 0),
          saticiIndirimi: k.saticiIndirimi ?? 0,
          kanalIndirimi: k.kanalIndirimi ?? 0,
          kdvOrani: k.kdvOrani,
        };
      });
    const onek = s.paketNo ? `${s.kanal}:${s.siparisNo}:${s.paketNo}` : `${s.kanal}:${s.siparisNo}`;
    return kalemler.length ? satirlaraBol(s.kanal, onek, s.siparisNo, s.paketNo, zaman, kalemler, kz, fin, kdvBul) : [];
  };

  const islenenPazaryeriIadeleri = new Set<string>();
  for (const s of paketler) {
    if (g.kanal && g.kanal !== s.kanal) continue;
    if (s.stokDisi || durumBul(s.kanal) === 'test') continue;
    const zaman = Date.parse(s.tarih);
    if (Number.isNaN(zaman)) continue;
    if (satisMi(s)) {
      const satis = pazaryeriSatisSatirlari(s, zaman, f, paketler);
      if (aralikta(finansGunu(zaman))) satirlar.push(...satis);
      const aktifKalemler = s.kalemler.filter((k) => SATIS_DURUMLARI.has(k.durum));
      aktifKalemler.forEach((k, idx) => {
        if (!satis[idx]) return;
        const iadeler = kismiIadeler(k, s.tarih);
        satirlar.push(...kismiIadeSatirlari(satis[idx]!, iadeler).filter((x) => aralikta(x.gun)));
        const firma = s.kanal === 'trendyol' ? (s.kargoFirma || f.onMuhasebe.tyKargoFirmasi || 'dhl') : (kargoKodu(s.kargoFirma) ?? f.hbAyar.kargoFirmasi);
        const donus = donusKargoSatiri(satis[idx]!, f, s.kanal, s.siparisNo, firma, iadeler, k.desi ?? (k.urunId ? f.hbUrunler[k.urunId]?.desi : undefined));
        if (donus && aralikta(donus.gun)) satirlar.push(donus);
      });
      continue;
    }

    // Aynı siparişin birden fazla iade paketi varsa sipariş geneli iade kaybı tek kez yazılır
    const iadeAnahtari = `${s.kanal}:${s.siparisNo}`;
    if (islenenPazaryeriIadeleri.has(iadeAnahtari)) continue;

    // Teslim edilmiş (ekstrede satışı oluşmuş) sipariş iade edildiyse satış kendi gününde kalır, iade gününde ters kaydı
    // yazılır (QA-01 P1-02). Teslimden önceki iptalde satış oluşmadığı için ters kayıt da yoktur.
    const tyE = s.kanal === 'trendyol' ? tyEkstreBul(f, s.siparisNo) : undefined;
    const hbKayitlari = s.kanal === 'hepsiburada' ? hbKayitlariBul(f, s.siparisNo).filter((x) => hbGrubu(x.tur) !== 'aktarim') : [];
    const satisOldu = (tyE?.brut ?? 0) > 0 || hbKayitlari.some((x) => hbGrubu(x.tur) === 'satis') || s.gecmis.some((x) => x.durum === 'teslim-edildi');
    const hbIadeGunu = hbKayitlari.filter((x) => hbGrubu(x.tur) === 'iade').map(hbKayitGunu).filter(Boolean).sort().at(-1);
    const iadeZamani = iadeAni(s, tyE, hbIadeGunu);
    if (satisOldu) {
      const grup = paketler.filter((x) => x.kanal === s.kanal && x.siparisNo === s.siparisNo && !x.stokDisi && !satisMi(x)).map(satisGorunumu);
      // Satış tarafı: iade hareketleri çıkarılmış ekstre (yoksa satış anı tahmini). Ters kayıt satışla birebir aynı tutardır.
      let fin: Finans = f;
      if (tyE) {
        const satisParcalari = tyE.parcalar
          ? Object.fromEntries(Object.entries(tyE.parcalar).filter(([, p]) => !(p.tur && TY_IADE_TURLERI.has(p.tur))))
          : undefined;
        const satisE = satisParcalari && Object.values(satisParcalari).some((p) => p.tur === 'Sale' || p.tur === 'PayByLink')
          ? parcalardanSatir(tyE.id, satisParcalari) : undefined;
        fin = { ...f, trendyol: [...f.trendyol.filter((x) => x.id !== tyE.id), ...(satisE ? [satisE] : [])] };
      } else if (hbKayitlari.length) {
        fin = { ...f, hepsiburada: f.hepsiburada.filter((x) => !(x.siparisNo === s.siparisNo && hbGrubu(x.tur) === 'iade')) };
      }
      for (const p of grup) {
        const pZaman = Date.parse(p.tarih);
        if (Number.isNaN(pZaman)) continue;
        const satis = pazaryeriSatisSatirlari(p, pZaman, fin, grup);
        if (aralikta(finansGunu(pZaman))) satirlar.push(...satis);
        if (aralikta(finansGunu(iadeZamani))) satirlar.push(...satis.map((r) => tersKayit(r, iadeZamani)));
      }
    }
    if (Number.isNaN(iadeZamani) || !aralikta(finansGunu(iadeZamani))) {
      islenenPazaryeriIadeleri.add(iadeAnahtari);
      continue;
    }

    // Satılamaz (hasarlı) ayrılan iade kalemlerinin alış maliyeti de gerçek zarardır
    let hasarliMaliyet = 0;
    for (const k of s.kalemler) {
      if (k.stok === 'hasarli' && k.urunId) {
        const m = maliyetBul(f, k.urunId, zaman).maliyet;
        if (m !== undefined) hasarliMaliyet += m * k.adet;
      }
    }

    // İade/iptal zararı (03.12.2026 tamamlama): ekstre gelmeden de giden + dönüş kargosu, iade edilmeyen hizmet bedeli ve
    // (satış oluşmadan dönen pakette) kullanılan ambalaj; gerçek kayıt gelince tahminlerin yerine o geçer. Tahminler işaretlidir.
    const kargoyaCikti = satisOldu || ['kargoda', 'teslim-edildi', 'teslim-edilemedi', 'iade'].includes(s.durum)
      || s.gecmis.some((x) => ['kargoda', 'teslim-edildi', 'teslim-edilemedi', 'iade'].includes(x.durum));
    const iadeDesi = (() => {
      let d = 0;
      for (const k of s.kalemler) {
        const birim = k.desi ?? (k.urunId ? f.hbUrunler[k.urunId]?.desi : undefined);
        if (birim === undefined) return undefined;
        d += birim * k.adet;
      }
      return Math.max(1, d);
    })();
    const satisGunuIade = finansGunu(zaman);
    // Satış hiç oluşmadan (teslim edilemeden) dönen pakette ambalaj kullanıldı ama satış satırı yok: zarar satırına yazılır
    const ambalaj = !satisOldu && kargoyaCikti ? paketlemeTutari(f, s.kalemler, zaman, s.id) : undefined;

    if (s.kanal === 'trendyol') {
      const e = tyE;
      const iadeEkstrede = Boolean(e && e.iade > 0);
      if (!iadeEkstrede && !kargoyaCikti && hasarliMaliyet === 0) continue;
      islenenPazaryeriIadeleri.add(iadeAnahtari);
      const kdv = s.kalemler[0]?.kdvOrani ?? kdvBul(s.kalemler[0]?.urunId);
      const saticiKalan = iadeEkstrede ? e!.brut - e!.indirim - e!.iade : 0;
      const gelir = Math.round((saticiKalan * 100) / (100 + kdv));
      // Komisyon: iade ekstrede görünmeden önce iade edileceği varsayılır (Trendyol iadede komisyonu geri verir)
      const komisyon = iadeEkstrede ? e!.komisyon : 0;
      const notlar: string[] = [];
      let kargo: number;
      let kargoTahmini = false;
      // KDV hariç tutarlar ayrı izlenir: ekstre (KDV dahil) grubu bir kez yuvarlanır, fatura/tarife kalemleri kendi net tutarıyla
      let ekNet = 0;
      if (e && e.kargo !== 0) {
        kargo = e.kargo; // ekstrede siparişe bağlı kargo (gidiş/dönüş Trendyol'un kestiği kadar)
      } else {
        const tahmin = (tutar?: number) => kargoTahmini_({ kanal: 'trendyol', firma: s.kargoFirma || f.onMuhasebe.tyKargoFirmasi || 'dhl', desi: iadeDesi, gun: satisGunuIade, tutar });
        const gidenF = tyKargoKalemi(f, s.siparisNo, 'gonderi');
        const donusF = tyKargoKalemi(f, s.siparisNo, 'iade');
        const gidenNet = gidenF?.net ?? (kargoyaCikti ? tahmin(s.toplam).net ?? 0 : 0);
        const donusNet = donusF?.net ?? (kargoyaCikti ? tahmin().net ?? 0 : 0);
        const giden = gidenF?.dahil ?? dahilYap(gidenNet)!;
        const donus = donusF?.dahil ?? dahilYap(donusNet)!;
        kargoTahmini = kargoyaCikti && (gidenF === undefined || donusF === undefined);
        kargo = giden + donus;
        ekNet += gidenNet + donusNet;
        if (kargoTahmini) notlar.push(iadeDesi === undefined ? 'desi girilmediği için kargo zararı hesaplanamadı' : 'giden/dönüş kargosu tarifeden tahmini');
      }
      let hizmet = e ? e.hizmet + e.diger : 0;
      let hizmetTahmini = false;
      // Ekstrede iade işlenmiş ve hizmet bedeli 0 ise Trendyol kesmemiştir: tahmin yalnız iade ekstreye düşmeden önce
      if (hizmet === 0 && kargoyaCikti && !iadeEkstrede) {
        const net = tyHizmetBedeli(satisGunuIade);
        if (net > 0) { hizmet = dahilYap(net)!; hizmetTahmini = true; ekNet += net; notlar.push('iade edilmeyen hizmet bedeli tahmini'); }
      }
      const kesintiDahil = komisyon + kargo + hizmet;
      const ekDahil = (e && e.kargo !== 0 ? 0 : kargo) + (hizmetTahmini ? hizmet : 0);
      const kesinti = Math.round((kesintiDahil - ekDahil) / 1.2) + ekNet + (ambalaj?.net ?? 0);
      if (gelir === 0 && kesinti === 0 && hasarliMaliyet === 0) continue;
      const netKar = gelir - kesinti - hasarliMaliyet;
      if (ambalaj) notlar.push('teslim edilemeden dönen pakette kullanılan ambalaj');
      satirlar.push({
        anahtar: `trendyol:${s.siparisNo}:iade`,
        tur: 'iade-kaybi',
        kanal: 'trendyol',
        siparisNo: s.siparisNo,
        gun: finansGunu(iadeZamani),
        zamanMs: iadeZamani,
        urunId: s.kalemler[0]?.urunId,
        urunAdi: s.kalemler.map((k) => k.ad).join(', '),
        adet: 0,
        birimSatisFiyati: 0,
        urunSatisTutari: 0,
        kargoTahsilati: 0,
        musteriOdedigi: 0,
        saticiIndirimi: 0,
        kanalIndirimi: 0,
        saticiGeliri: saticiKalan,
        kdvOrani: kdv,
        kdvHaricGelir: gelir,
        maliyet: hasarliMaliyet,
        maliyetKaynagi: 'iade',
        komisyon,
        kargo,
        hizmet,
        ...(ambalaj ? { paketleme: ambalaj.dahil, paketlemeKdvHaric: ambalaj.net } : {}),
        kesintiKdvHaric: kesinti,
        stopaj: e?.stopaj ?? 0,
        hakedis: saticiKalan - kesintiDahil - (e?.stopaj ?? 0),
        netKar,
        ...(kargoTahmini ? { kargoTahmini: true } : {}),
        ...(hizmetTahmini ? { hizmetTahmini: true } : {}),
        durum: e ? 'kesin' : 'tahmini',
        not: [
          hasarliMaliyet > 0
            ? 'İade hasarlı/satılamaz ayrıldı; ürün maliyeti ve iade kesintileri zarar olarak yazıldı'
            : 'İade/iptal: ürün stoğa döndü sayıldı; geri alınmayan kargo ve kesintiler zarar olarak yazıldı',
          ...notlar,
        ].join(' · '),
      });
    } else if (s.kanal === 'hepsiburada') {
      const hbK = hbKayitlari;
      const hbIadeVar = hbK.some((x) => hbGrubu(x.tur) === 'iade');
      if (!hbIadeVar && !kargoyaCikti && hasarliMaliyet === 0) continue;
      islenenPazaryeriIadeleri.add(iadeAnahtari);
      const kdv = s.kalemler[0]?.kdvOrani ?? kdvBul(s.kalemler[0]?.urunId);
      let kalanSatis = 0;
      let komDahil = 0, komHaric = 0, krgDahil = 0, krgHaric = 0, hizDahil = 0, hizHaric = 0, stopaj = 0;
      for (const x of hbK) {
        const gr = hbGrubu(x.tur);
        const yon = x.gelir ? -1 : 1;
        if (gr === 'satis' || gr === 'iade') kalanSatis += x.gelir ? x.tutar : -x.tutar;
        else if (gr === 'komisyon' || gr === 'kampanya') { komDahil += yon * x.tutar; komHaric += yon * x.net; }
        else if (gr === 'kargo') { krgDahil += yon * x.tutar; krgHaric += yon * x.net; }
        else if (gr === 'stopaj') stopaj += yon * x.tutar;
        else if (gr !== 'kdv') { hizDahil += yon * x.tutar; hizHaric += yon * x.net; }
      }
      // HB muhasebe kaydında kargo yoksa giden + dönüş, siparişin firmasının HB tarifesinden tahmin edilir
      const notlar: string[] = [];
      let kargoTahmini = false;
      if (krgDahil === 0 && kargoyaCikti) {
        const firma = kargoKodu(s.kargoFirma) ?? f.hbAyar.kargoFirmasi;
        const net = firma ? kargoTahmini_({ kanal: 'hepsiburada', firma, desi: iadeDesi, gun: satisGunuIade }).net : undefined;
        if (net !== undefined) {
          krgHaric = net * 2;
          krgDahil = dahilYap(net)! * 2;
          kargoTahmini = true;
          notlar.push('giden/dönüş kargosu tarifeden tahmini');
        }
      }
      if (ambalaj) notlar.push('teslim edilemeden dönen pakette kullanılan ambalaj');
      const gelir = Math.round((kalanSatis * 100) / (100 + kdv));
      const kesinti = komHaric + krgHaric + hizHaric + (ambalaj?.net ?? 0);
      if (gelir === 0 && kesinti === 0 && hasarliMaliyet === 0) continue;
      satirlar.push({
        anahtar: `hepsiburada:${s.siparisNo}:iade`,
        tur: 'iade-kaybi',
        kanal: 'hepsiburada',
        siparisNo: s.siparisNo,
        gun: finansGunu(iadeZamani),
        zamanMs: iadeZamani,
        urunId: s.kalemler[0]?.urunId,
        urunAdi: s.kalemler.map((k) => k.ad).join(', '),
        adet: 0,
        birimSatisFiyati: 0,
        urunSatisTutari: 0,
        kargoTahsilati: 0,
        musteriOdedigi: 0,
        saticiIndirimi: 0,
        kanalIndirimi: 0,
        saticiGeliri: kalanSatis,
        kdvOrani: kdv,
        kdvHaricGelir: gelir,
        maliyet: hasarliMaliyet,
        maliyetKaynagi: 'iade',
        komisyon: komDahil,
        kargo: krgDahil,
        hizmet: hizDahil,
        ...(ambalaj ? { paketleme: ambalaj.dahil, paketlemeKdvHaric: ambalaj.net } : {}),
        kesintiKdvHaric: kesinti,
        stopaj,
        hakedis: kalanSatis - (komDahil + krgDahil + hizDahil) - stopaj,
        netKar: gelir - kesinti - hasarliMaliyet,
        ...(kargoTahmini ? { kargoTahmini: true } : {}),
        durum: hbIadeVar ? 'kesin' : 'tahmini',
        not: [
          hasarliMaliyet > 0
            ? 'Hepsiburada iadesi satılamaz ayrıldı; ürün maliyeti ve iade kesintileri zarar olarak yazıldı'
            : 'Hepsiburada iade/iptal: geri alınmayan kargo ve kesintiler zarar olarak yazıldı',
          ...notlar,
        ].join(' · '),
      });
    }
  }
  return satirlar.sort((a, b) => b.zamanMs - a.zamanMs);
}

const bosUrun = (anahtar: string, urunId: string | undefined, urunAdi: string): UrunKarlilik => ({
  anahtar,
  urunId,
  urunAdi,
  adet: 0,
  karliAdet: 0,
  karliSatir: 0,
  siparis: 0,
  urunSatisTutari: 0,
  musteriOdedigi: 0,
  saticiGeliri: 0,
  kdvHaricGelir: 0,
  maliyet: 0,
  kesintiKdvHaric: 0,
  komisyon: 0,
  kargo: 0,
  hizmet: 0,
  paketleme: 0,
  stopaj: 0,
  netKar: 0,
  karliGelir: 0,
  karliSaticiGeliri: 0,
  eksikSatir: 0,
  tahminiSatir: 0,
  tumSatirlarEksik: false,
  kanallar: {},
  ortalamaFiyat: 0,
});

/** Ürün bazlı kârlılık: satış adedi, ortalama birim satış fiyatı, net kâr, marj, adet başı kâr. En çok kazandıran üstte. */
export function urunKarliligi(satirlar: DefterSatiri[]): UrunKarlilik[] {
  const tablo = new Map<string, UrunKarlilik & { _siparis: Set<string> }>();
  for (const r of satirlar) {
    const anahtar = r.urunId ?? 'ad:' + r.urunAdi;
    const u = tablo.get(anahtar) ?? { ...bosUrun(anahtar, r.urunId, r.urunAdi), _siparis: new Set<string>() };
    if (r.tur === 'satis') u._siparis.add(r.kanal + r.siparisNo);
    u.adet += r.adet;
    u.urunSatisTutari += r.urunSatisTutari;
    u.musteriOdedigi += r.musteriOdedigi;
    u.saticiGeliri += r.saticiGeliri;
    u.kdvHaricGelir += r.kdvHaricGelir;
    u.maliyet += r.maliyet ?? 0;
    u.kesintiKdvHaric += r.kesintiKdvHaric ?? 0;
    u.komisyon += r.komisyon;
    u.kargo += r.kargo;
    u.hizmet += r.hizmet;
    u.paketleme += r.paketleme ?? 0;
    u.stopaj += r.stopaj;
    if (r.netKar !== undefined) {
      u.netKar += r.netKar;
      u.karliGelir += r.kdvHaricGelir;
      u.karliSaticiGeliri += r.saticiGeliri;
      u.karliAdet += r.adet;
      u.karliSatir++;
      if (r.durum === 'tahmini' || (r.durum === 'kesin' && r.paketlemeEksik)) u.tahminiSatir++;
    }
    if (r.durum === 'eksik') u.eksikSatir++;
    u.kanallar[r.kanal] = (u.kanallar[r.kanal] ?? 0) + r.adet;
    tablo.set(anahtar, u);
  }
  return [...tablo.values()]
    .map(({ _siparis, ...u }) => {
      const tumSatirlarEksik = u.karliSatir === 0 && u.eksikSatir > 0;
      return {
        ...u,
        siparis: _siparis.size,
        tumSatirlarEksik,
        ortalamaFiyat: u.adet ? Math.round(u.urunSatisTutari / u.adet) : 0,
        marj: u.karliGelir > 0 ? u.netKar / u.karliGelir : undefined,
        ciroMarji: u.karliSaticiGeliri > 0 ? u.netKar / u.karliSaticiGeliri : undefined,
        adetBasiKar: u.karliAdet > 0 && u.eksikSatir === 0 ? Math.round(u.netKar / u.karliAdet) : undefined,
      };
    })
    .sort((a, b) => (Number(!b.tumSatirlarEksik) - Number(!a.tumSatirlarEksik)) || b.netKar - a.netKar || b.adet - a.adet);
}

export function defterToplami(satirlar: DefterSatiri[]): DefterToplami {
  const t: DefterToplami = {
    satir: satirlar.length,
    adet: 0,
    karliAdet: 0,
    karliSatir: 0,
    siparis: new Set(satirlar.filter((r) => r.tur === 'satis').map((r) => r.kanal + r.siparisNo)).size,
    urunSatisTutari: 0,
    musteriOdedigi: 0,
    saticiGeliri: 0,
    kdvHaricGelir: 0,
    maliyet: 0,
    kesintiKdvHaric: 0,
    komisyon: 0,
    kargo: 0,
    hizmet: 0,
    paketleme: 0,
    stopaj: 0,
    netKar: 0,
    karliGelir: 0,
    karliSaticiGeliri: 0,
    eksikSatir: 0,
    tahminiSatir: 0,
    kesinKar: 0,
    tahminiKar: 0,
    eksikGelir: 0,
    karliMaliyet: 0,
    karliKesinti: 0,
    karliKomisyon: 0,
    karliKargo: 0,
    karliHizmet: 0,
    karliPaketleme: 0,
  };
  const brut = { komisyon: 0, kargo: 0, hizmet: 0 };
  for (const r of satirlar) {
    t.adet += r.adet;
    t.urunSatisTutari += r.urunSatisTutari;
    t.musteriOdedigi += r.musteriOdedigi;
    t.saticiGeliri += r.saticiGeliri;
    t.kdvHaricGelir += r.kdvHaricGelir;
    t.maliyet += r.maliyet ?? 0;
    t.kesintiKdvHaric += r.kesintiKdvHaric ?? 0;
    t.komisyon += r.komisyon;
    t.kargo += r.kargo;
    t.hizmet += r.hizmet;
    t.paketleme += r.paketleme ?? 0;
    t.stopaj += r.stopaj;
    if (r.netKar !== undefined) {
      t.netKar += r.netKar;
      t.karliMaliyet += r.maliyet ?? 0;
      t.karliKesinti += r.kesintiKdvHaric ?? 0;
      t.karliPaketleme += r.paketlemeKdvHaric ?? 0;
      brut.komisyon += r.komisyon;
      brut.kargo += r.kargo;
      brut.hizmet += r.hizmet;
      t.karliGelir += r.kdvHaricGelir;
      t.karliSaticiGeliri += r.saticiGeliri;
      t.karliAdet += r.adet;
      t.karliSatir++;
      // Paketlemesi girilmemiş satırın kârı kesin sayılmaz
      if (r.durum === 'kesin' && !r.paketlemeEksik) t.kesinKar += r.netKar;
      else t.tahminiKar += r.netKar;
    }
    if (r.netKar === undefined) t.eksikGelir += r.kdvHaricGelir;
    if (r.durum === 'eksik') t.eksikSatir++;
    if (r.durum === 'tahmini' || (r.durum === 'kesin' && r.paketlemeEksik)) t.tahminiSatir++;
  }
  // Paketleme KDV hariç tutarıyla ayrı; kalan pazaryeri kesintileri aynı KDV oranıyla faturalanır:
  // KDV hariç toplam, KDV dahil paylarla bölünür (kuruş farkı hizmette kalır)
  const pazaryeriKesintisi = t.karliKesinti - t.karliPaketleme;
  const brutToplam = brut.komisyon + brut.kargo + brut.hizmet;
  if (brutToplam !== 0) {
    t.karliKomisyon = Math.round(pazaryeriKesintisi * brut.komisyon / brutToplam);
    t.karliKargo = Math.round(pazaryeriKesintisi * brut.kargo / brutToplam);
  }
  t.karliHizmet = pazaryeriKesintisi - t.karliKomisyon - t.karliKargo;
  return {
    ...t,
    marj: t.karliGelir > 0 ? t.netKar / t.karliGelir : undefined,
    ciroMarji: t.karliSaticiGeliri > 0 ? t.netKar / t.karliSaticiGeliri : undefined,
  };
}

/** Ürün satış kârından düşülen dönem giderleri. Ürün alımı (stok), komisyon/hizmet (ekstreden satırlarda),
 *  web kargo faturası (satırlarda tahmini kargo olarak) zaten satış defterinde olduğundan burada ikinci kez düşülmez.
 *  Reklam bakiyesi yüklemesi ön ödemedir: yalnız "Reklam (harcanan)" kâr düşürür. */
// 'paket' (ambalaj alımı) faaliyet gideri DEĞİLDİR (03.12.2026): kullanılan ambalaj her siparişin kârından paketleme maliyeti
// olarak düşülür; alım faturası da ayrıca düşülürse aynı para iki kez gider olur. Alım nakit çıkışı + indirilecek KDV olarak kalır.
export const FAALIYET_GIDERLERI = ['reklam', 'iade', 'diger'] as const;
/** Satış satırı var ve hiçbirinin kârı hesaplanamıyorsa toplam, sıfır kâr olarak gösterilmez. */
export const karGosterilebilir = (ozet: Pick<DefterToplami, 'karliSatir' | 'eksikSatir'>) => ozet.eksikSatir === 0 || ozet.karliSatir > 0;

/**
 * `siparisDisiKesinti`: Trendyol'un siparişe bağlı olmayan kesintileri (TY-K: reklam, ceza…; KDV hariç, kuruş). Muhasebe kararı
 * 04.12.2026 (denetim F-05): Günlük çetele'de olduğu gibi faaliyet kârından düşülür. Hesap: onMuhasebe.tySiparisDisiKesinti.
 * Genel giderler gibi kanala dağıtılmaz; kanal seçiliyken çağıranlar 0 verir.
 */
export function faaliyetOzeti(satirlar: DefterSatiri[], giderler: Finans['giderler'], bas: string, son: string, siparisDisiKesinti = 0) {
  const toplam = defterToplami(satirlar);
  const donemGider = giderler.filter((x) => x.tarih >= bas && x.tarih <= son);
  // Gider belgesinde indirilebilir KDV girildiyse KDV hariç tutar; KDV girilmediyse tutarın tamamı (KDV kendiliğinden ayrıştırılmaz)
  const faaliyetGideri = donemGider.filter((x) => (FAALIYET_GIDERLERI as readonly string[]).includes(x.kategori)).reduce((t, x) => t + x.tutar - (x.kdv ?? 0), 0);
  const haricGider = donemGider.filter((x) => !(FAALIYET_GIDERLERI as readonly string[]).includes(x.kategori)).reduce((t, x) => t + x.tutar, 0);
  const elleGider = faaliyetGideri;
  const toplamGider = elleGider + siparisDisiKesinti;
  return { ...toplam, faaliyetGideri: toplamGider, elleGider, haricGider, siparisDisiKesinti, faaliyetKari: toplam.netKar - toplamGider };
}
