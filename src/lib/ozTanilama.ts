/**
 * Kendi hatalarını bulan sistem — İş Merkezi öz-tanılama kuralları (OPT-06 / P1-1, 06.12.2026).
 *
 * Kurallar yalnız OKUR ve görev üretir: hiçbir sipariş iptal edilmez, fiyat/stok/desi/maliyet kendiliğinden değiştirilmez.
 * Görevler her açılışta güncel veriden yeniden hesaplanır: sorun çözülünce görev kendiliğinden kapanır (ayrı "kapat" kaydı yok).
 * Uyarı yorgunluğu olmasın diye aynı kök sorun tek görevde toplanır ve eşikler sıkıdır (hakediş farkı > 1 TL, desi farkı
 * > %15 ve > 25 TL, maliyet sapması > %40). "Kesin" (veri çelişkisi) ile "şüphe" (kontrol edin) ayrı yazılır.
 */
import { hakEdis, type Finans } from './finans';
import { gelirVergisiTarifesi } from './gelirVergisi';
import { KARGO_TABLO_TARIHI } from './hepsiburadaTarife';
import { TY_TABLO_TARIHI } from './trendyolKargoTablosu';
import { dogrulanmisKomisyonFaturasiMi } from './trendyolFinans';
import { kargoTahmini } from './kargoTarife';
import { gercekDesiler } from './tyKargoFatura';
import { urunKanalHesabi, type FiyatBaglami, type FiyatKanali } from './fiyatMotoru';
import { mukerrerAlis } from './onMuhasebe';
import { KANALLAR, KANAL_LISTESI, type PazaryeriSiparisi } from './pazaryeri';
import { huniOzeti, webOdemeHunisi } from './paytrHata';
import type { Magaza, Siparis } from './sema';

/** İş Merkezi öncelik grubu (küçük önce): kargoya yetişme → süreli fatura/iade → stok → reddedilen işlem → finans farkı → zarar → eksik bilgi → diğer */
export const ONCELIK = { kargo: 0, sureli: 1, stok: 2, red: 3, finans: 4, zarar: 5, eksik: 6, diger: 7 } as const;
export type OncelikGrubu = keyof typeof ONCELIK;

export type Tanilama = {
  kod: string;
  grup: OncelikGrubu;
  ad: string;
  aciklama: string;
  sayi: number | string;
  url: string;
  ton: 'kirmizi' | 'turuncu' | 'gri';
  eylem: string;
  kanal?: 'web' | 'trendyol' | 'hepsiburada';
  /** kesin: veride çelişki var · supheli: kontrol edin (yanlış alarm olabilir) · inceleme: hata değil, gözden geçirin */
  kesinlik: 'kesin' | 'supheli' | 'inceleme';
};

export type TanilamaGirdisi = {
  magaza: Pick<Magaza, 'urunler'>;
  webSiparisleri: Siparis[];
  pazar: PazaryeriSiparisi[];
  finans: Finans;
  baglam: FiyatBaglami;
  /** Ürün → web'de ödeme bekleyen siparişlerin ayırdığı adet */
  webAyrilan: ReadonlyMap<string, number>;
  /** Gönderilemeyen müşteri e-postası sayısı (veritabanından; okunamazsa undefined) */
  hataliEposta?: number;
  simdi?: number;
};

const GUN = 86_400_000;
const tlYaz = (k: number) => (k / 100).toLocaleString('tr-TR', { maximumFractionDigits: 2 }) + ' TL';
const ilkUc = (l: string[]) => l.slice(0, 3).join(', ') + (l.length > 3 ? ` (+${l.length - 3})` : '');
const telAnahtari = (s: Siparis) => (s.musteri.tel ?? '').replace(/\D/g, '').slice(-10) || (s.musteri.eposta ?? '').trim().toLocaleLowerCase('tr');
/** Geçici (yer tutucu) fatura numarası: pazaryeri/sipariş kimliğiyle kapatılmış, GİB numarası girilmemiş */
export const geciciFaturaNo = (no: string) => /^(TY|HB|WEB|TR|GECICI)[-_ ]/i.test(no.trim());

/** 1) Mükerrer sipariş şüphesi: aynı telefon/e-posta + aynı tutar + 15 dk içinde iki web siparişi. Hiçbir sipariş iptal edilmez. */
export function mukerrerWebSiparisleri(liste: Siparis[]): [Siparis, Siparis][] {
  const gecerli = liste.filter((s) => !s.paytr?.test && s.durum !== 'iptal' && telAnahtari(s))
    .sort((a, b) => Date.parse(a.tarih) - Date.parse(b.tarih));
  const ciftler: [Siparis, Siparis][] = [];
  for (let i = 0; i < gecerli.length; i++) {
    for (let j = i + 1; j < gecerli.length; j++) {
      const a = gecerli[i]!, b = gecerli[j]!;
      if (Date.parse(b.tarih) - Date.parse(a.tarih) > 15 * 60_000) break;
      if (telAnahtari(a) === telAnahtari(b) && Math.abs(a.toplam - b.toplam) < 0.01) ciftler.push([a, b]);
    }
  }
  return ciftler;
}

/** 9) Şu anki fiyatıyla zararına satışta olan ürün-kanal çiftleri (ortak fiyat motoruyla). Bilerek onaylananlar ayrı döner. */
export function zarardakiUrunler(b: FiyatBaglami, urunler: Magaza['urunler']) {
  const zarar: { urunId: string; ad: string; kanal: FiyatKanali; netKar: number; fiyat: number }[] = [];
  const onayli: typeof zarar = [];
  for (const u of urunler) {
    if (u.durum !== 'yayinda') continue;
    const kanallar: FiyatKanali[] = ['web', ...KANAL_LISTESI.filter((k) => {
      const e = b.ayar.kanallar[k].urunler[u.id];
      return Boolean(e?.kod && e.satista !== false);
    })];
    for (const kanal of kanallar) {
      const h = urunKanalHesabi(b, u, kanal);
      if (h.netKar === undefined || h.netKar >= 0 || !h.fiyat) continue;
      const kayit = { urunId: u.id, ad: `${u.marka} ${u.kisaAd}`, kanal, netKar: h.netKar, fiyat: h.fiyat };
      // Bu fiyat gerekçeyle bilerek onaylandıysa (fiyat onay geçmişi) uyarı tekrarlanmaz, bilgi olarak kalır
      const bilerek = b.finans.fiyatOnaylari.some((x) => x.urunId === u.id && x.kanal === kanal && Math.abs(x.fiyat - h.fiyat) < 100);
      (bilerek ? onayli : zarar).push(kayit);
    }
  }
  return { zarar, onayli };
}

/**
 * 9b) Yalnızca hedef kâr marjının (varsayılan %10) altında kalan, ancak ZARARDA OLMAYAN (netKar >= 0) ürün-kanal çiftleri (STAB-01 §1).
 * Alış maliyeti eksik olanlar (netKar === undefined) kesinlikle dahil edilmez.
 */
export function hedefAltiUrunler(b: FiyatBaglami, urunler: Magaza['urunler']) {
  const hedefMarj = (b.finans.onMuhasebe.hedefMarjBp ?? 1000) / 10_000;
  const liste: { urunId: string; ad: string; kanal: FiyatKanali; netKar: number; marj: number; fiyat: number }[] = [];
  for (const u of urunler) {
    if (u.durum !== 'yayinda') continue;
    const kanallar: FiyatKanali[] = ['web', ...KANAL_LISTESI.filter((k) => {
      const e = b.ayar.kanallar[k].urunler[u.id];
      return Boolean(e?.kod && e.satista !== false);
    })];
    for (const kanal of kanallar) {
      const h = urunKanalHesabi(b, u, kanal, { hedefMarj });
      if (h.netKar === undefined || h.netKar < 0 || h.marj === undefined || h.marj >= hedefMarj || !h.fiyat) continue;
      liste.push({ urunId: u.id, ad: `${u.marka} ${u.kisaAd}`, kanal, netKar: h.netKar, marj: h.marj, fiyat: h.fiyat });
    }
  }
  return { hedefMarj, liste };
}

/**
 * 9c) Pazaryeri komisyon oranı değişip henüz fiyatı güncellenmemiş veya incelendiği onaylanmamış aktif ürünler (STAB-01 §1).
 */
export function komisyonuDegisenUrunler(b: FiyatBaglami, urunler: Magaza['urunler'], simdi = Date.now()) {
  const liste: {
    urunId: string; ad: string; kanal: 'trendyol' | 'hepsiburada';
    eskiBp: number; yeniBp: number; eskiKar?: number; yeniKar?: number; karKaybi?: number;
  }[] = [];
  for (const u of urunler) {
    if (u.durum !== 'yayinda') continue;
    for (const kanal of KANAL_LISTESI) {
      const e = b.ayar.kanallar[kanal].urunler[u.id];
      if (!e?.kod || e.satista === false) continue;
      if (e.komisyonBp === undefined || e.komisyonOncekiBp === undefined || e.komisyonBp === e.komisyonOncekiBp || !e.komisyonDegisim) continue;
      const degisimMs = Date.parse(e.komisyonDegisim);
      if (!Number.isFinite(degisimMs) || simdi - degisimMs > 30 * GUN) continue;
      if (e.komisyonGoruldu === e.komisyonDegisim) continue;
      const yeniH = urunKanalHesabi(b, u, kanal);
      const eskiH = urunKanalHesabi(b, u, kanal, { degisiklik: { oranBp: e.komisyonOncekiBp } });
      const karKaybi = eskiH.netKar !== undefined && yeniH.netKar !== undefined ? eskiH.netKar - yeniH.netKar : undefined;
      liste.push({
        urunId: u.id, ad: `${u.marka} ${u.kisaAd}`, kanal,
        eskiBp: e.komisyonOncekiBp, yeniBp: e.komisyonBp,
        eskiKar: eskiH.netKar, yeniKar: yeniH.netKar, karKaybi,
      });
    }
  }
  return liste;
}

export function ozTanilama(g: TanilamaGirdisi): Tanilama[] {
  const simdi = g.simdi ?? Date.now();
  const f = g.finans;
  const sonuc: Tanilama[] = [];
  const ekle = (t: Tanilama) => { if (t.sayi !== 0) sonuc.push(t); };
  const urunAdi = new Map(g.magaza.urunler.map((u) => [u.id, `${u.marka} ${u.kisaAd}`]));

  // 1) Mükerrer: web siparişi (şüphe) ve alış faturası (kesin)
  const ciftWeb = mukerrerWebSiparisleri(g.webSiparisleri);
  ekle({
    kod: 'mukerrer-siparis', grup: 'stok', kesinlik: 'supheli', kanal: 'web', ton: 'turuncu', eylem: 'Siparişleri Karşılaştır',
    ad: 'Çift sipariş olabilir (aynı müşteri, aynı tutar, 15 dk içinde)',
    aciklama: `${ilkUc(ciftWeb.map(([a, b]) => `${a.no} / ${b.no}`))}. Müşteri yanlışlıkla iki kez ödemiş olabilir; kontrol edin. Hiçbir sipariş kendiliğinden iptal edilmez.`,
    sayi: ciftWeb.length, url: ciftWeb.length ? '/yonetim/siparisler?durum=tumu&sec=' + encodeURIComponent('web:' + ciftWeb[0]![1].no) : '/yonetim/siparisler',
  });
  const ciftAlis = f.alisFaturalari.filter((x) => x.durum !== 'iptal' && mukerrerAlis(f, { tedarikciId: x.tedarikciId, no: x.no, ettn: x.ettn, id: x.id }));
  ekle({
    kod: 'mukerrer-alis', grup: 'finans', kesinlik: 'kesin', ton: 'kirmizi', eylem: 'Alış Faturalarını Aç',
    ad: 'Aynı alış faturası iki kez kayıtlı (maliyet/stok iki kez işlenmiş olabilir)',
    aciklama: `${ilkUc([...new Set(ciftAlis.map((x) => x.no))])}. Fazla kaydı iptal edin; stok ve maliyet etkisini kontrol edin.`,
    sayi: new Set(ciftAlis.map((x) => x.no)).size, url: '/yonetim/finans/alis',
  });

  // 2) Stok: depo stoğu web'de ayrılan adetten az (fazla satış riski)
  const eksikStok = g.magaza.urunler.filter((u) => (g.webAyrilan.get(u.id) ?? 0) > u.stok);
  ekle({
    kod: 'stok-ayrilan', grup: 'stok', kesinlik: 'kesin', ton: 'kirmizi', kanal: 'web', eylem: 'Stoğu Düzelt',
    ad: 'Depo stoğu, ödeme bekleyen web siparişlerinin ayırdığı adetten az',
    aciklama: `${ilkUc(eksikStok.map((u) => `${urunAdi.get(u.id)} (stok ${u.stok}, ayrılan ${g.webAyrilan.get(u.id)})`))}. Ödeme gelirse ürün olmayabilir.`,
    sayi: eksikStok.length, url: '/yonetim/urunler?filtre=kritik',
  });

  // 3) Geçici numarayla kapatılmış faturalar (GİB numarası / XML yok)
  const gecici = f.faturalar.filter((x) => !x.iptal && geciciFaturaNo(x.no));
  ekle({
    kod: 'gecici-fatura-no', grup: 'sureli', kesinlik: 'kesin', ton: 'turuncu', eylem: 'GİB Numaralarını Gir',
    ad: 'Geçici numarayla kaydedilmiş fatura (GİB numarası / XML eksik)',
    aciklama: `${ilkUc(gecici.map((x) => x.no))}. GİB portalındaki gerçek fatura numarasını ya da XML’ini Faturalar ekranında kaydedin.`,
    sayi: gecici.length, url: '/yonetim/finans/faturalar?q=' + encodeURIComponent(gecici[0]?.no.split(/[-_ ]/)[0] ?? ''),
  });

  // 3b) QA-06 (08.12.2026): faturası kayıtlı siparişin GİB'de hâlâ açık taslağı var → imzalanırsa ikinci resmî fatura olur.
  //     Canlıda 5 HB siparişinde görüldü (taslak GİB'e gitti, ardından fatura HB'den "yüklü" alındı). Yalnız uyarır; taslağa dokunmaz.
  const faturali = new Set(f.faturalar.filter((x) => !x.iptal).map((x) => `${x.kanal}:${x.kayit}`));
  const gibAcik = (d?: string) => d === 'taslak' || d === 'mevcut' || d === 'belirsiz' || d === 'gonderiliyor';
  const ikinciTaslak = f.faturaTaslaklari.filter((t) => gibAcik(t.gib?.durum) && faturali.has(t.anahtar));
  // 08.12 canlı geri bildirim: bunların büyük çoğunluğu kullanıcının imzaladığı (kesinleşmiş) ama XML'i panele alınmamış faturalar.
  // Panel imzayı XML gelmeden bilemez; bu yüzden "mükerrer" diye kırmızı değil, önce XML alınmasını isteyen turuncu iş. İmzasız kalan
  // taslak XML alımından sonra da listede kalır; o zaman kullanıcı onu portalda siler.
  ekle({
    kod: 'gib-taslak-faturali', grup: 'sureli', kesinlik: 'inceleme', ton: 'turuncu', eylem: 'XML’leri Al',
    ad: 'İmzalanan faturaların GİB XML’i panele alınmadı',
    aciklama: `${ilkUc(ikinciTaslak.map((t) => t.gib?.belgeNo ?? t.anahtar.replace(/^[a-z]+:[a-z]+-/, '')))}. GİB portalındaki eklentide tarih aralığını seçip “Aralığı ZIP indir”e basın, inen ZIP’i Faturalar › “İmzalı GİB belgelerini arşivleyin” alanına bırakın; geçici numaralar GİB numarasına yükselir. Sonra burada kalan taslak imzalanmamıştır: kanalda başka fatura olduğu için onu portalda imzalamadan silin.`,
    sayi: ikinciTaslak.length, url: '/yonetim/finans/faturalar',
  });

  // 3c) GİB'e aktarım başladı ama 2 saattir sonuç yazılmadı (eklenti kapandı / yanıt kayboldu). Otomatik tekrar YOK: portalda bakılmalı.
  const askida = f.faturaTaslaklari.filter((t) => t.gib?.durum === 'gonderiliyor' && !faturali.has(t.anahtar)
    && simdi - Date.parse(t.gib.tarih) > 2 * 3600_000);
  ekle({
    kod: 'gib-askida', grup: 'sureli', kesinlik: 'kesin', ton: 'turuncu', eylem: 'Portalda Kontrol Et',
    ad: 'GİB’e aktarımı yanıtsız kalan taslak',
    aciklama: `${ilkUc(askida.map((t) => t.anahtar.replace(/^[a-z]+:[a-z]+-/, '')))}. Taslak GİB’de oluşmuş olabilir: portalda arayın; varsa sonucu kaydedin, yoksa “taslak yok” deyip yeniden aktarın.`,
    sayi: askida.length, url: '/yonetim/finans/faturalar',
  });

  // 3d) PayTR komisyon oranı girilmemiş: web satışlarında kâr/hakediş eksik ya da fazla görünür
  ekle({
    kod: 'paytr-oran-eksik', grup: 'eksik', kesinlik: 'kesin', ton: 'turuncu', eylem: 'PayTR Oranını Gir', kanal: 'web',
    ad: 'PayTR komisyon oranı kayıtlı değil',
    aciklama: 'Web kâr ve hakediş hesabı PayTR kesintisini 0 sayıyor. Fiyatlandırma › Kurallar ve kesintiler’de tek çekim oranını (ör. 2,89) kaydedin.',
    sayi: f.onMuhasebe.posOranBp === undefined ? 1 : 0, url: '/yonetim/fiyatlar/kurallar#kesintiler',
  });

  // 4) Maliyet anomalisi: alış maliyeti KDV hariç satış fiyatını aşıyor (kesin hata şüphesi) ya da son değişim > %40 (inceleme)
  const maliyetSatistanYuksek = g.magaza.urunler.filter((u) => {
    const m = f.hbUrunler[u.id]?.maliyet;
    const kdv = f.hbUrunler[u.id]?.kdv ?? 20;
    return u.durum === 'yayinda' && m !== undefined && u.fiyat > 0 && m >= Math.round((u.fiyat * 100 * 100) / (100 + kdv));
  });
  ekle({
    kod: 'maliyet-yuksek', grup: 'eksik', kesinlik: 'supheli', ton: 'kirmizi', eylem: 'Maliyeti Kontrol Et',
    ad: 'Alış maliyeti web satış fiyatını (KDV hariç) aşıyor',
    aciklama: `${ilkUc(maliyetSatistanYuksek.map((u) => urunAdi.get(u.id)!))}. Maliyet yanlış girilmiş ya da ürün zararına satılıyor olabilir; maliyet otomatik değiştirilmez.`,
    sayi: maliyetSatistanYuksek.length, url: '/yonetim/fiyatlar#f-' + encodeURIComponent(maliyetSatistanYuksek[0]?.id ?? ''),
  });
  const sapma = Object.entries(f.maliyetGecmisi).flatMap(([id, l]) => {
    const son = [...l].filter((x) => x.maliyet !== null).sort((a, b) => Date.parse(a.an) - Date.parse(b.an)).slice(-2);
    if (son.length < 2 || !son[0]!.maliyet || simdi - Date.parse(son[1]!.an) > 30 * GUN) return [];
    const oran = Math.abs(son[1]!.maliyet! - son[0]!.maliyet!) / son[0]!.maliyet!;
    return oran > 0.4 && urunAdi.has(id) ? [`${urunAdi.get(id)} (${tlYaz(son[0]!.maliyet!)} → ${tlYaz(son[1]!.maliyet!)})`] : [];
  });
  ekle({
    kod: 'maliyet-sapma', grup: 'eksik', kesinlik: 'inceleme', ton: 'turuncu', eylem: 'Maliyet Geçmişini Aç',
    ad: 'Son 30 günde alış maliyeti %40’tan fazla değişen ürün',
    aciklama: `${ilkUc(sapma)}. Alış faturasında birim/adet yanlış okunmuş olabilir; doğruysa işlem gerekmez.`,
    sayi: sapma.length, url: '/yonetim/finans/maliyet-gecmisi',
  });

  // 5) Hakediş farkı: bankaya geçen ≠ hesaplanan hakediş (> 1 TL) ve türü tanınmayan Trendyol hareketi
  const farkli = f.trendyol.filter((x) => x.banka !== undefined && Math.abs(x.banka - hakEdis(x)) > 100);
  const siniflanmamis = Object.values(f.trendyolBekleyen).filter((p) => p.kaynak?.durum === 'siniflandirilmadi' && !dogrulanmisKomisyonFaturasiMi(p.kaynak));
  ekle({
    kod: 'hakedis-farki', grup: 'finans', kesinlik: 'kesin', kanal: 'trendyol', ton: 'turuncu', eylem: 'Hakedişi Aç',
    ad: 'Trendyol’un ödediği tutar hesaplanan hakedişten farklı (> 1 TL)',
    aciklama: `${farkli.length} ekstre kaydı; toplam fark ${tlYaz(farkli.reduce((t, x) => t + (x.banka! - hakEdis(x)), 0))}. Kesinti dökümünü kontrol edin; gerekirse Trendyol’a itiraz edin.`,
    sayi: farkli.length, url: '/yonetim/finans/hakedis?kanal=trendyol#kayitlar',
  });
  ekle({
    kod: 'siniflanmamis', grup: 'finans', kesinlik: 'kesin', kanal: 'trendyol', ton: 'turuncu', eylem: 'Hareketleri İncele',
    ad: 'Türü tanınmayan Trendyol cari hareketi (kâra katılmadı)',
    aciklama: `${ilkUc([...new Set(siniflanmamis.map((p) => p.kaynak!.hamTur))])}. Hareketin ne olduğunu kontrol edin; tanınınca kâra doğru işlenir.`,
    sayi: siniflanmamis.length, url: '/yonetim/finans/hakedis?kanal=trendyol',
  });

  // 6) Kargo faturası desisi ürün kartındaki desiden farklı (> %15 ve kargo farkı > 25 TL). Desi otomatik değiştirilmez.
  const gercek = gercekDesiler(f, g.pazar);
  const desiFarki = [...gercek].flatMap(([id, l]) => {
    const kart = f.hbUrunler[id]?.desi;
    if (kart === undefined || !l.length || !urunAdi.has(id)) return [];
    const sirali = l.map((x) => x.desi).sort((a, b) => a - b);
    const orta = sirali[Math.floor(sirali.length / 2)]!;
    const firma = g.baglam.finans.onMuhasebe.tyKargoFirmasi || 'dhl';
    const a = kargoTahmini({ kanal: 'trendyol', firma, desi: kart }).net, b = kargoTahmini({ kanal: 'trendyol', firma, desi: orta }).net;
    if (a === undefined || b === undefined) return [];
    return Math.abs(orta - kart) / Math.max(kart, 1) > 0.15 && Math.abs(b - a) > 2500 ? [{ id, kart, orta, fark: b - a }] : [];
  });
  ekle({
    kod: 'desi-farki', grup: 'finans', kesinlik: 'kesin', kanal: 'trendyol', ton: 'turuncu', eylem: 'Desiyi Kontrol Et',
    ad: 'Kargo faturasındaki desi ürün kartındaki desiden farklı',
    aciklama: `${ilkUc(desiFarki.map((x) => `${urunAdi.get(x.id)}: kart ${x.kart}, faturada ${x.orta} desi (${x.fark > 0 ? '+' : '−'}${tlYaz(Math.abs(x.fark))}/gönderi)`))}. Ürün kartında desiyi güncelleyin ya da kargo firmasına itiraz edin; desi kendiliğinden değişmez.`,
    sayi: desiFarki.length, url: desiFarki.length === 1 ? '/yonetim/urunler/' + encodeURIComponent(desiFarki[0]!.id) + '?bolum=fiyat#bolum-kargo' : '/yonetim/finans/paketleme',
  });

  // 7) Reddedilen fiyat gönderimi ve gönderilemeyen müşteri e-postası
  for (const k of KANAL_LISTESI) {
    const red = Object.entries(g.baglam.ayar.kanallar[k].urunler).filter(([, e]) => e.fiyatHata);
    ekle({
      kod: 'fiyat-red:' + k, grup: 'red', kesinlik: 'kesin', kanal: k, ton: 'kirmizi', eylem: 'Fiyatları Aç',
      ad: `${KANALLAR[k]} fiyat gönderimini reddetti`,
      aciklama: `${ilkUc(red.map(([id, e]) => `${urunAdi.get(id) ?? id}: ${e.fiyatHata}`))}. Kanaldaki fiyat eski kaldı; fiyatı düzeltip yeniden gönderin.`,
      sayi: red.length, url: '/yonetim/fiyatlar?gorunum=' + k,
    });
  }
  ekle({
    kod: 'eposta-hata', grup: 'red', kesinlik: 'kesin', kanal: 'web', ton: 'turuncu', eylem: 'E-postaları Gör',
    ad: 'Müşteriye gönderilemeyen e-posta (sipariş/fatura bildirimi)',
    aciklama: 'E-posta sağlayıcısı reddetti ya da adres hatalı. Servis Kontrolü’nde nedenini görün; gerekirse müşteriye telefonla ulaşın.',
    sayi: g.hataliEposta ?? 0, url: '/yonetim/servis-kontrol#eposta',
  });
  // Web ödeme hunisi (STAB-01 Paket 7): tamamlanmayan kartlı ödemeler hangi adımda kaldı. Hata değil, gözden geçirme;
  // sipariş kendiliğinden iptal/yeniden açılmaz, müşteriye bir şey gönderilmez.
  const huni = webOdemeHunisi(g.webSiparisleri, simdi, 14);
  const kayip = huni.basarisiz + huni.bildirimsiz;
  ekle({
    kod: 'web-odeme-tamamlanmadi', grup: 'red', kesinlik: 'inceleme', kanal: 'web',
    // Tek kişinin art arda denemeleri (çoğu zaman mağaza sahibinin kendi denemesi) turuncu alarm sayılmaz
    ton: huni.kayipKisi >= 2 && kayip > huni.odendi ? 'turuncu' : 'gri', eylem: 'Siparişleri Gör',
    ad: `Son 14 günde ${kayip} web ödemesi tamamlanmadı · ${huni.kayipKisi === 1 ? 'hepsi aynı kişiden' : `${huni.kayipKisi} farklı kişi`} (${huni.baslatilan} denemeden ${huni.odendi} ödendi)`,
    aciklama: `${huniOzeti(huni)}. Sepet tutarı ${huni.kayipTutar.toLocaleString('tr-TR', { maximumFractionDigits: 2 })} TL.${huni.kayipKisi === 1 ? ' Denemeler aynı telefon numarasından; kendi denemenizse dikkate almayın.' : ' Müşteriye ulaşıp yardım teklif edebilirsiniz.'} Sipariş kendiliğinden yeniden açılmaz.`,
    sayi: kayip, url: '/yonetim/siparisler?durum=iptal&kanal=web',
  });

  // 8) Eski veri: kargo tarifeleri 90 günden eski (bilgi; gerçek tutar kargo faturasından gelir)
  const eski = [['Hepsiburada/web kargo tarifesi', KARGO_TABLO_TARIHI], ['Trendyol kargo tarifesi', TY_TABLO_TARIHI]]
    .filter(([, t]) => simdi - Date.parse(t + 'T00:00:00+03:00') > 90 * GUN);
  ekle({
    kod: 'eski-tarife', grup: 'diger', kesinlik: 'inceleme', ton: 'gri', eylem: 'Kesinti Ayarlarını Aç',
    ad: 'Kargo tarifesi 90 günden eski',
    aciklama: `${eski.map(([a, t]) => `${a} (${t.split('-').reverse().join('.')})`).join(' · ')}. Satıcı panelindeki güncel tabloyla karşılaştırın; kâr tahmini eski tarifeyle yapılıyor.`,
    sayi: eski.length, url: '/yonetim/fiyatlar/kurallar#kesintiler',
  });

  // 9) Komisyon değişimi, zararına satış ve hedef kâr altı (birbirinden ayrı; fiyat asla kendiliğinden değişmez)
  const komDegisen = komisyonuDegisenUrunler(g.baglam, g.magaza.urunler, simdi);
  const bpYaz = (bp: number) => '%' + (bp / 100).toLocaleString('tr-TR', { maximumFractionDigits: 2 });
  const arttiMi = komDegisen.some((x) => x.yeniBp > x.eskiBp);
  const zararaDusuren = komDegisen.some((x) => (x.yeniKar ?? 0) < 0);
  ekle({
    kod: 'komisyon-degisti', grup: 'zarar', kesinlik: 'kesin',
    ton: zararaDusuren ? 'kirmizi' : arttiMi ? 'turuncu' : 'gri',
    eylem: 'Komisyon ve Kârı İncele',
    ad: arttiMi ? 'Pazaryeri komisyon oranı değişti (kâr marjını kontrol edin)' : 'Pazaryeri komisyon oranı güncellendi',
    aciklama: `${ilkUc(komDegisen.map((x) => `${x.ad} (${KANALLAR[x.kanal]} ${bpYaz(x.eskiBp)} → ${bpYaz(x.yeniBp)}${x.karKaybi !== undefined && x.karKaybi !== 0 ? `, kâr ${x.karKaybi > 0 ? '−' : '+'}${tlYaz(Math.abs(x.karKaybi))}` : ''})`))}. Geçmiş siparişlerin komisyonu korunur; canlı fiyatlar onayınız olmadan değiştirilmez.`,
    sayi: komDegisen.length, url: '/yonetim/fiyatlar?durum=komisyon',
  });

  const { zarar, onayli } = zarardakiUrunler(g.baglam, g.magaza.urunler);
  ekle({
    kod: 'fiyat-zarar', grup: 'zarar', kesinlik: 'kesin', ton: 'kirmizi', eylem: 'Fiyatları Düzelt',
    ad: 'Şu anki fiyatıyla zararına satışta olan ürün',
    aciklama: `${ilkUc(zarar.map((x) => `${x.ad} (${x.kanal === 'web' ? 'Web' : KANALLAR[x.kanal]} ${tlYaz(x.fiyat)}: ${tlYaz(x.netKar)})`))}. Fiyat kendiliğinden değişmez; Fiyatlandırma’da düzeltin ya da gerekçeyle onaylayın.`,
    sayi: zarar.length, url: '/yonetim/fiyatlar?durum=zarar',
  });
  ekle({
    kod: 'fiyat-zarar-onayli', grup: 'zarar', kesinlik: 'inceleme', ton: 'gri', eylem: 'Onay Geçmişini Gör',
    ad: 'Bilerek onaylanmış zararına fiyat (gerekçeli)',
    aciklama: `${ilkUc(onayli.map((x) => `${x.ad} (${x.kanal === 'web' ? 'Web' : KANALLAR[x.kanal]})`))}. Kampanya bittiyse fiyatı geri almayı unutmayın.`,
    sayi: onayli.length, url: '/yonetim/fiyatlar?durum=zarar',
  });
  const { hedefMarj, liste: hedefAlti } = hedefAltiUrunler(g.baglam, g.magaza.urunler);
  ekle({
    kod: 'fiyat-hedef-alti', grup: 'zarar', kesinlik: 'inceleme', ton: 'turuncu', eylem: 'Marjları İncele',
    ad: `Hedef kâr marjının (%${(hedefMarj * 100).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}) altında kalan ürün (zararda değil)`,
    aciklama: `${ilkUc(hedefAlti.map((x) => `${x.ad} (${x.kanal === 'web' ? 'Web' : KANALLAR[x.kanal]} +%${(x.marj * 100).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} · ${tlYaz(x.netKar)})`))}. Ürün kârdadır ancak hedef marjın altındadır; canlı fiyat kendiliğinden değişmez.`,
    sayi: hedefAlti.length, url: '/yonetim/fiyatlar?durum=hedef-alti',
  });

  // 10) Vergi bilgisi: kanal KDV oranı çelişkisi (inceleme) ve gelir vergisi tarifesi
  const kdvCeliski = g.magaza.urunler.filter((u) => {
    if (u.durum !== 'yayinda') return false;
    const oranlar = [g.baglam.ayar.kanallar.trendyol.ilanlar[u.id]?.kdv, f.hbUrunler[u.id]?.kdv].filter((x): x is number => x !== undefined);
    return new Set(oranlar).size > 1;
  });
  ekle({
    kod: 'kdv-celiski', grup: 'eksik', kesinlik: 'inceleme', ton: 'turuncu', eylem: 'KDV’yi Kontrol Et',
    ad: 'Ürünün KDV oranı kanallar arasında farklı (inceleyin)',
    aciklama: `${ilkUc(kdvCeliski.map((u) => `${urunAdi.get(u.id)} (Trendyol %${g.baglam.ayar.kanallar.trendyol.ilanlar[u.id]?.kdv} / kayıt %${f.hbUrunler[u.id]?.kdv})`))}. Hata olmayabilir; faturadaki oranın doğru olduğunu teyit edin. Oran kendiliğinden değiştirilmez.`,
    sayi: kdvCeliski.length, url: '/yonetim/urunler/' + encodeURIComponent(kdvCeliski[0]?.id ?? '') + '?bolum=fiyat',
  });
  const yil = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Istanbul', year: 'numeric' }).format(simdi);
  const gelecek = String(Number(yil) + 1);
  const yilSonunaGun = (Date.parse(`${gelecek}-01-01T00:00:00+03:00`) - simdi) / GUN;
  const tarifeEksik = !gelirVergisiTarifesi(yil) ? yil : yilSonunaGun <= 30 && !gelirVergisiTarifesi(gelecek) ? gelecek : undefined;
  ekle({
    kod: 'gelir-vergisi', grup: 'eksik', kesinlik: 'inceleme', ton: tarifeEksik === yil ? 'turuncu' : 'gri', eylem: 'Vergi Merkezini Aç',
    ad: `${tarifeEksik ?? ''} gelir vergisi dilimleri sistemde yok`,
    aciklama: tarifeEksik === yil
      ? `${yil} yılı resmî dilimleri girilmediği için gelir vergisi tahmini yapılmıyor (eski yılın tarifesi resmî sayılmaz).`
      : `Yeni yıla ${Math.ceil(yilSonunaGun)} gün kaldı; ${gelecek} dilimleri Resmî Gazete’de yayımlanınca eklenmeli. ${yil} tarifesi ${gelecek} için resmî kabul edilmez.`,
    sayi: tarifeEksik ? '!' : 0, url: '/yonetim/finans/vergi',
  });

  return sonuc;
}

/* ───────── Kargo SLA (P1-1): bugün kargoya yetişmesi gerekenler "Önce bunlar"a çıkar ───────── */
const ISTANBUL = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
const istanbulAn = (t: number) => {
  const p = Object.fromEntries(ISTANBUL.formatToParts(t).map((x) => [x.type, x.value]));
  return { gun: `${p.year}-${p.month}-${p.day}`, saat: Number(p.hour) + Number(p.minute) / 60, haftaSonu: p.weekday === 'Sat' || p.weekday === 'Sun' };
};
/** Pazaryeri paketinin son kargolama anına 4 saatten az kaldı ya da geçti */
export const pazaryeriKargoAcil = (sonKargo: number, simdi: number) => Number.isFinite(sonKargo) && sonKargo - simdi < 4 * 3_600_000;
/**
 * Web "aynı gün kargo" sözü (hafta içi kesim saatine kadar ödenen sipariş aynı gün kargoda): bugün kesimden önce ödenmiş,
 * henüz kargolanmamış siparişlerde kesime 2 saatten az kaldıysa (ya da geçtiyse) acil.
 */
export function webKargoAcil(s: Pick<Siparis, 'durum' | 'tarih' | 'gecmis'>, kesimSaati: number, simdi: number): boolean {
  if (s.durum !== 'odendi' && s.durum !== 'hazirlaniyor') return false;
  const simdiI = istanbulAn(simdi);
  if (simdiI.haftaSonu || simdiI.saat < kesimSaati - 2) return false;
  const odeme = Date.parse(s.gecmis.find((x) => x.durum === 'odendi')?.tarih ?? s.tarih);
  if (!Number.isFinite(odeme)) return false;
  const o = istanbulAn(odeme);
  return o.gun === simdiI.gun && o.saat < kesimSaati;
}
