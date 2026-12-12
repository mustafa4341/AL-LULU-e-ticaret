/**
 * Fatura taslağı — yarı otomatik faturalandırmanın 1. aşaması (03.12.2026).
 *
 * Akış: sipariş gelir → taslak siparişten kendiliğinden hesaplanır (alıcı, fatura adresi, kalemler, KDV, toplam) →
 * sistem eksik/hatalı bilgiyi kontrol eder ve uygun gün geldiğinde içeriği sabitler →
 * mağaza sahibi taslağı GİB'e aktarır ve portalda imzalar → belge arşivlenir ve kanala iletilir.
 *
 * Taslak hiçbir yerde "kesilmiş fatura" sayılmaz: ciroya, KDV'ye, vergi ekranına yalnız kaydedilmiş fatura girer.
 * Onay, onaylanan içeriğin SHA-256 özetiyle sabitlenir; sipariş (ya da düzeltme) sonradan değişirse özet tutmaz, onay düşer.
 * Bu dosyadaki işlevler saftır (veritabanına dokunmaz) ve tests/fatura-taslak.mjs ile sınanır.
 */
import { createHash } from 'node:crypto';
import { finansGunu, type FaturaTaslakKaydi, type TaslakDuzeltme, type TaslakIcerik } from './finans';
import type { FaturaAdayi } from './faturaMerkezi';
import { tasiyiciDurumu } from './tasiyici';
import { tcknGecerli, vknGecerli } from './kimlikNo';

/** Bireysel alıcının TCKN'si bilinmiyorsa e-Arşiv'de kullanılan genel numara (nihai tüketici) */
export const GENEL_TCKN = '11111111111';

export type KontrolSeviyesi = 'engel' | 'uyari' | 'bilgi';
export type TaslakKontrol = { kod: string; seviye: KontrolSeviyesi; mesaj: string };
export type TaslakDurumu = 'eksik' | 'inceleme' | 'degisti' | 'onayli' | 'gib' | 'iletilecek' | 'hata' | 'iade-gerekli' | 'tamam';

/** Durum adı, rozet rengi ve sıradaki iş (ekranda yalnız bu tek iş gösterilir) */
export const TASLAK_DURUMLARI: Record<TaslakDurumu, { ad: string; ton: 'kirmizi' | 'turuncu' | 'mavi' | 'yesil' | 'gri'; is: string }> = {
  eksik: { ad: 'Eksik bilgi', ton: 'kirmizi', is: 'Eksik bilgiyi tamamlayın' },
  inceleme: { ad: 'Taslak hazır', ton: 'mavi', is: 'GİB’e aktarın' },
  degisti: { ad: 'Taslak güncellendi', ton: 'mavi', is: 'GİB’e aktarın' },
  onayli: { ad: 'GİB’e hazır', ton: 'mavi', is: 'GİB’e aktarın' },
  gib: { ad: 'GİB’de imza bekliyor', ton: 'mavi', is: 'GİB portalında imzalayıp numarayı kaydedin' },
  iletilecek: { ad: 'İletim bekliyor', ton: 'turuncu', is: 'Faturayı müşteriye / kanala iletin' },
  hata: { ad: 'İletim hatası', ton: 'kirmizi', is: 'İletimi yeniden deneyin' },
  'iade-gerekli': { ad: 'İade/iptal belgesi gerekli', ton: 'kirmizi', is: 'Fatura kesildikten sonra iade/iptal oldu: resmî belgeyi kaydedin' },
  tamam: { ad: 'Tamamlandı', ton: 'yesil', is: '' },
};

/**
 * Ekranda gösterilecek durum: "gib" aşamasında aktarımın gerçek sonucu da hesaba katılır. QA-04: sonucu belirsiz (yanıt kopmuş ya da
 * portaldaki değerler paketle uyuşmamış) aktarım listede "GİB'de imza bekliyor" diye BAŞARILI gibi görünüyordu.
 */
export function taslakDurumBilgisi(t: { durum: TaslakDurumu; kayit?: Pick<FaturaTaslakKaydi, 'gib'> }): { ad: string; ton: 'kirmizi' | 'turuncu' | 'mavi' | 'yesil' | 'gri'; is: string } {
  if (t.durum === 'gib' && t.kayit?.gib?.durum === 'belirsiz') {
    return { ad: 'GİB aktarımı belirsiz — imzalamayın', ton: 'kirmizi', is: 'Portalda “Düzenlenen Belgeler”i kontrol edin; taslak yoksa “taslak yok / sildim” kaydedin' };
  }
  if (t.durum === 'gib' && t.kayit?.gib?.durum === 'mevcut') return { ...TASLAK_DURUMLARI.gib, ad: 'Portalda belge var — kontrol edip imzalayın' };
  if (t.durum === 'onayli' && t.kayit?.gib?.durum === 'gonderiliyor') {
    return { ad: 'GİB aktarım sonucu bekleniyor', ton: 'turuncu', is: 'GİB portalında “Düzenlenen Belgeler”i kontrol edin; taslak oluşmadıysa “taslak yok / sildim” kaydedin' };
  }
  return TASLAK_DURUMLARI[t.durum];
}

/**
 * Onay: makinenin doğrulayabildiği her şey (mükerrer fatura, tutar, KDV kaynağı, alıcı alanları, taşıyıcı, tarihler) otomatik
 * kontrol edilir ve ekranda ✓ olarak gösterilir. Kullanıcıdan yalnız tek bir açık son onay istenir; turuncu uyarı varsa
 * onları okuduğunu ayrıca işaretler. (Eskiden her siparişte dört kutu vardı; çoğu makinenin zaten bildiği şeylerdi.)
 */
export const ONAY_KUTULARI = [
  ['incelendi', 'Taslağı inceledim: alıcı, ürünler, tutar ve kargo bilgileri doğru'],
  ['uyarilar', 'Turuncu uyarıları okudum ve kabul ediyorum'],
] as const;
/** Bu taslakta işaretlenmesi gereken kutular */
export const gerekliKutular = (k: TaslakKontrol[]) => ONAY_KUTULARI.filter(([kod]) => kod === 'incelendi' || k.some((x) => x.seviye === 'uyari')).map(([kod]) => kod);

/** Otomatik doğrulama grupları (ekranda ✓ / ✗): hangi kontrol kodları hangi gruba girer */
const GRUP_KODLARI: [string, string[]][] = [
  ['Mükerrer fatura yok', ['mukerrer']],
  ['Alıcı, fatura adresi ve belge türü tam', ['alici-ad', 'fatura-adresi', 'vkn-yok', 'vkn-bicim', 'vd-yok', 'tckn-gecersiz', 'efatura-teyit', 'efatura-gerekli']],
  ['Tutar siparişle tutarlı', ['tutar-farki', 'satir-yok', 'kanal-indirimi-teyit']],
  ['KDV oranları doğrulandı', ['kdv-yok', 'kdv-celiski']],
  ['Ödeme bilgisi tam', ['odeme-tarihi']],
];
export function otomatikKontroller(a: Pick<FaturaAdayi, 'fatura' | 'taslak'>): { ad: string; tamam: boolean }[] {
  const engeller = new Set(a.taslak.kontroller.filter((k) => k.seviye === 'engel').map((k) => k.kod));
  return GRUP_KODLARI.map(([ad, kodlar]) => ({ ad, tamam: ad === 'Mükerrer fatura yok' ? !a.fatura : !kodlar.some((k) => engeller.has(k)) }));
}

const rakam = (s?: string) => (s ?? '').replace(/\s+/g, '');

export { tcknGecerli, vknGecerli };

/** Kanalın maskelediği ("12*******90") ya da bozuk numara: bilinmiyor sayılır, uydurulmaz */
const maskeli = (t?: string) => !!t && /[^0-9\s]/.test(t);

type Alici = FaturaAdayi['alici'];

/** Elle düzeltilmiş alıcı alanlarını kanaldan gelen alıcının üstüne uygular. Boş metin = alanı temizle. */
export function duzeltmeUygula(alici: Alici, d: TaslakDuzeltme = {}): Alici {
  const x: Alici = { ...alici };
  const yaz = <K extends 'ad' | 'firma' | 'vergiDairesi' | 'vergiNo' | 'adres' | 'il' | 'ilce'>(k: K) => {
    const v = d[k];
    if (v === undefined) return;
    if (v === '') delete x[k]; else x[k] = v as Alici[K];
  };
  (['ad', 'firma', 'vergiDairesi', 'vergiNo', 'adres', 'il', 'ilce'] as const).forEach(yaz);
  if (x.adres === undefined) x.adres = '';
  if (x.ad === undefined) x.ad = '';
  if (d.tip) x.tip = d.tip;
  if (d.tckn !== undefined) x.tckn = d.tckn || undefined;
  if (x.tip === 'kurumsal') {
    x.tckn = undefined;
    x.tcknBilinmiyor = false;
  } else {
    const bilinen = x.tckn && x.tckn !== GENEL_TCKN && !maskeli(x.tckn) ? rakam(x.tckn) : undefined;
    x.tckn = bilinen ?? GENEL_TCKN;
    x.tcknBilinmiyor = !bilinen;
  }
  return x;
}

/** Onaylanacak / GİB'e aktarılacak içerik. Alan sırası sabittir (özet bu sırayla hesaplanır). */
export function taslakIcerigi(a: Pick<FaturaAdayi, 'kanal' | 'siparisNo' | 'paketNo' | 'alici' | 'satirlar' | 'toplam' | 'aciklama'> & Partial<Pick<FaturaAdayi, 'internet'>>): TaslakIcerik {
  const al = a.alici;
  const alici: TaslakIcerik['alici'] = { tip: al.tip, ad: al.ad.trim(), adres: al.adres.trim() };
  if (al.tip === 'bireysel') alici.tckn = al.tckn || GENEL_TCKN;
  if (al.firma) alici.firma = al.firma.trim();
  if (al.vergiDairesi) alici.vergiDairesi = al.vergiDairesi.trim();
  if (al.vergiNo) alici.vergiNo = rakam(al.vergiNo);
  if (al.il) alici.il = al.il.trim();
  if (al.ilce) alici.ilce = al.ilce.trim();
  const icerik: TaslakIcerik = {
    kanal: a.kanal, siparisNo: a.siparisNo, belgeTuru: 'e-arsiv', alici,
    // İndirimsiz tutar yalnız gerçek indirim varsa sabitlenir (indirimsiz satırların özeti eskisiyle aynı kalır)
    satirlar: a.satirlar.map((s) => ({
      ad: s.ad, adet: s.adet, kdvOrani: s.kdvOrani, dahil: s.dahil, haric: s.haric, kdv: s.kdv,
      ...(s.brut !== undefined && Number.isInteger(s.brut) && s.brut > s.dahil ? { brut: s.brut } : {}),
    })),
    toplam: { matrah: a.toplam.matrah, kdv: a.toplam.kdv, genel: a.toplam.genel },
    aciklama: a.aciklama,
  };
  if (a.paketNo) icerik.paketNo = a.paketNo;
  if (a.internet) {
    const i = a.internet;
    // GİB'e aktarılmış taslağın özeti, sipariş sonradan kargoya verilince değişmesin (yoksa portaldaki taslak "eski içerik" sayılırdı)
    const gonderim = i.gonderimSabit ? i.gonderimSabit.gun : i.gonderimGercek ?? i.gonderimPlanli;
    const tur = i.gonderimSabit ? i.gonderimSabit.tur : i.gonderimGercek ? 'gercek' as const : 'planli' as const;
    icerik.internet = {
      webAdresi: i.webAdresi, odemeSekli: i.odemeSekli,
      ...(i.odemeTarihi ? { odemeTarihi: i.odemeTarihi } : {}),
      ...(i.tasiyici ? { tasiyiciUnvan: i.tasiyici.unvan, tasiyiciVkn: i.tasiyici.vkn } : {}),
      ...(gonderim ? { gonderimTarihi: gonderim, ...(tur ? { gonderimTuru: tur } : {}) } : {}),
    };
  }
  return icerik;
}

export const icerikOzeti = (i: TaslakIcerik): string => createHash('sha256').update(JSON.stringify(i), 'utf8').digest('hex');

const gunYaz = (g: string) => g.split('-').reverse().join('.');
const tl = (kurus: number) => (kurus / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' TL';
const KANAL_ADI = { web: 'Web sitesi', trendyol: 'Trendyol', hepsiburada: 'Hepsiburada' } as const;
const SATIS = new Set(['yeni', 'hazirlaniyor', 'kargoda', 'teslim-edildi', 'bilinmiyor']);
/** Yuvarlama dışında kabul edilen en büyük fark (kuruş) */
const TOLERANS = 5;

export type KontrolBaglami = {
  /** Aynı kanal siparişinin kaç pakete bölündüğü */
  paketSayisi?: number;
  /** Satırlara yazılamayan fark (web: satır toplamı − sipariş toplamı) */
  webFarki?: number;
  simdi?: number;
  /** Kullanıcının kanal panelinden teyit ettiği faturalanacak tutar (kuruş) */
  kanalTutarTeyidi?: number;
  /** Kurumsal alıcının e-Fatura durumu (kullanıcı teyidi) ve işletmenin e-Fatura kullanıcılığı (Fatura ayarları) */
  efatura?: 'kayitli-degil' | 'kayitli';
  isletmeEfatura?: boolean;
};

/**
 * Taslağın otomatik kontrolleri. engel: onay verilemez · uyari: dikkat, onaylanabilir · bilgi: yalnız bilgilendirme.
 * Eksik bilgi asla uydurulmaz: fatura adresi gelmediyse teslimat adresi kendiliğinden kullanılmaz, elle girilmesi istenir.
 */
export function taslakKontrolleri(a: FaturaAdayi, b: KontrolBaglami = {}): TaslakKontrol[] {
  const k: TaslakKontrol[] = [];
  const ekle = (seviye: KontrolSeviyesi, kod: string, mesaj: string) => k.push({ kod, seviye, mesaj });
  const al = a.alici;
  const kanal = KANAL_ADI[a.kanal];

  if (!a.satirlar.length) ekle('engel', 'satir-yok', 'Faturalanacak kalem kalmadı (tüm kalemler iptal ya da iade edilmiş).');
  if (al.tip === 'kurumsal') {
    if (!(al.firma || al.ad).trim()) ekle('engel', 'alici-ad', 'Kurumsal alıcının unvanı yok.');
    const vno = rakam(al.vergiNo);
    if (!vno) ekle('engel', 'vkn-yok', 'Kurumsal faturada vergi numarası zorunlu.');
    else if (!/^\d{10,11}$/.test(vno)) ekle('engel', 'vkn-bicim', 'Vergi numarası 10 haneli (şahıs şirketinde 11 haneli TC kimlik numarası) olmalı.');
    else if (vno.length === 10 ? !vknGecerli(vno) : !tcknGecerli(vno)) ekle('uyari', 'vkn-kontrol', `Vergi numarasının (${vno}) kontrol hanesi tutmuyor; alıcıya teyit ettirin.`);
    if (!al.vergiDairesi?.trim()) ekle('engel', 'vd-yok', 'Kurumsal faturada vergi dairesi zorunlu.');
  } else {
    if (!al.ad.trim()) ekle('engel', 'alici-ad', 'Fatura alıcısının adı soyadı yok.');
    if (al.tckn && al.tckn !== GENEL_TCKN && !tcknGecerli(al.tckn)) ekle('engel', 'tckn-gecersiz', `TC kimlik numarası (${al.tckn}) geçersiz. Doğrusunu girin ya da silin (genel numara ${GENEL_TCKN} kullanılır).`);
    else if (al.tcknBilinmiyor) ekle('bilgi', 'tckn-genel', `TC kimlik numarası bilinmiyor; faturada genel numara ${GENEL_TCKN} yazılır.`);
  }
  if (!al.adres.trim()) {
    ekle('engel', 'fatura-adresi', a.kanal === 'web'
      ? 'Fatura adresi yok. Müşteriye sorup “Bilgileri düzelt” ile girin.'
      : `Fatura adresi ${kanal} siparişinde gelmedi. Teslimat adresi kendiliğinden kullanılmaz: ${kanal} satıcı panelinden bakıp “Bilgileri düzelt” ile girin.`);
  }
  if (a.adresFarkli) ekle('bilgi', 'adres-farkli', 'Teslimat ve fatura adresi farklı. Fatura, fatura adresine göre hazırlanır; kargo etiketi teslimat adresine basılır.');

  // Tutar: siparişin toplamıyla karşılaştır
  if (a.kanal === 'web' && b.webFarki) {
    ekle('engel', 'tutar-farki', `Satırların toplamı sipariş toplamından ${tl(Math.abs(b.webFarki))} ${b.webFarki > 0 ? 'az' : 'fazla'}. Sipariş tutarını kontrol edin.`);
  }
  if (a.py) {
    const iptal = a.py.kalemler.filter((x) => !SATIS.has(x.durum));
    const fark = a.py.toplam > 0 ? a.toplam.genel - a.py.toplam : 0;
    if (Math.abs(fark) > TOLERANS) {
      if (a.kanal === 'trendyol' && !iptal.length) {
        ekle('engel', 'tutar-farki', `Taslak toplamı (${tl(a.toplam.genel)}) Trendyol’un “faturalanacak tutar”ından (${tl(a.py.toplam)}) farklı. Siparişi Trendyol’dan yenileyin ya da satıcı panelinden kontrol edin.`);
      } else {
        ekle(b.kanalTutarTeyidi === a.toplam.genel ? 'bilgi' : 'uyari', 'tutar-farki-kanal', `Taslak toplamı ${tl(a.toplam.genel)}, ${kanal}’un bildirdiği paket tutarı ${tl(a.py.toplam)}${iptal.length ? ' (iptal edilen kalemler nedeniyle olabilir)' : ''}. ${b.kanalTutarTeyidi === a.toplam.genel ? 'Faturalanacak tutar kanal paneliyle doğrulandı.' : `${kanal} panelindeki faturalanacak tutarla karşılaştırın.`}`);
      }
    }
    if (iptal.length) ekle('bilgi', 'kismi-iptal', `${iptal.length} kalem iptal ya da iade edildiği için faturaya alınmadı.`);
    const kanalInd = a.py.kalemler.filter((x) => SATIS.has(x.durum)).reduce((t, x) => t + (x.kanalIndirimi ?? 0), 0);
    const satInd = a.py.kalemler.filter((x) => SATIS.has(x.durum)).reduce((t, x) => t + (x.saticiIndirimi ?? 0), 0);
    if (satInd > 0) ekle('bilgi', 'satici-indirimi', `Sizin indiriminiz (${tl(satInd)}) satır tutarlarından düşüldü.`);
    if (kanalInd > 0) {
      if (a.kanal === 'trendyol') ekle('bilgi', 'kanal-indirimi', `Trendyol’un karşıladığı ${tl(kanalInd)} indirim düşülmüş tutar faturalanır (Trendyol: paket tutarı = faturalanacak tutar). Bu indirimi Trendyol size hakedişte öder.`);
      // Muhasebe kararı 04.12.2026 (işletme sahibi "muhasebeci gibi sen karar ver" dedi): Hepsiburada'nın karşıladığı indirimde de
      // Trendyol'la aynı kural uygulanır — müşteriye, indirim düşülmüş satır tutarı (müşterinin ödediği) faturalanır; indirimin
      // karşılığını Hepsiburada hakedişte öder ve kâr hesabında gelir sayılır (tutar + kanalIndirimi). Panel teyidi artık isteğe bağlıdır.
      else ekle('bilgi', 'kanal-indirimi', `Hepsiburada’nın karşıladığı ${tl(kanalInd)} indirim düşülmüş tutar (${tl(a.toplam.genel)}) faturalanır; Trendyol’la aynı kural. Bu indirimi Hepsiburada size hakedişte öder.${b.kanalTutarTeyidi === a.toplam.genel ? ' Tutarı Hepsiburada panelindekiyle karşılaştırdınız.' : ''}`);
    }
    if ((b.paketSayisi ?? 1) > 1) ekle('bilgi', 'bolunmus-paket', `Bu sipariş ${b.paketSayisi} pakete bölünmüş. Bu taslak yalnız bu paketin kalemlerini içerir; her paket ayrı faturalanır.`);
  }
  if (a.web) {
    const ind = a.web.kalemler.reduce((t, x) => t + (x.indirim ?? 0), 0);
    if (ind > 0) ekle('bilgi', 'satici-indirimi', `Set / sepet indirimi (${tl(Math.round(ind * 100))}) satır tutarlarına dağıtılmış olarak faturalanır.`);
    if (a.web.kalemler.some((x) => (x.iadeAdet ?? 0) > 0)) ekle('uyari', 'kismi-iade', 'Bu siparişte kısmi iade var; taslak satılan tüm adetleri içerir. İade fatura kesilmeden önce olduysa adetleri muhasebecinizle teyit edin.');
  }

  // KDV: oran yoksa ya da kaynaklar çelişiyorsa onay verilmez (yanlış oran vergi tutarını değiştirir: 2.700 TL'de %10 ile %20 arası 204,55 TL)
  const kdvsiz = a.satirlar.filter((s) => s.kdvKaynak === 'varsayilan');
  if (kdvsiz.length) ekle('engel', 'kdv-yok', `${kdvsiz.map((s) => s.ad).join(', ')} için KDV oranı hiçbir kayıtta yok (ekrandaki %20 geçicidir). “Bilgileri düzelt” bölümünden doğru oranı seçin ya da ürünün kanal kaydına KDV girin.`);
  for (const s of a.satirlar.filter((x) => x.kdvCeliski && x.kdvKaynak === 'kayit')) ekle('engel', 'kdv-celiski', `${s.ad}: KDV kayıtları çelişiyor (${s.kdvCeliski}). Doğru oranı “Bilgileri düzelt” bölümünden seçin.`);
  const elle = a.satirlar.filter((s) => s.kdvKaynak === 'elle');
  if (elle.length) ekle('bilgi', 'kdv-elle', `${elle.map((s) => `${s.ad} %${s.kdvOrani}`).join(', ')}: KDV oranı taslakta elle doğrulandı.`);

  // Kurumsal alıcı: e-Fatura / e-Arşiv ayrımı. İki taraf da e-Fatura kayıtlı kullanıcıysa e-Fatura zorunludur.
  // Alıcının kaydı otomatik sorgulanamıyor (GİB'in sorgu ekranı kullanıcı içindir): kullanıcı teyit etmeden belge türü varsayılmaz.
  if (al.tip === 'kurumsal' && !a.fatura) {
    const t = b.efatura;
    if (!t) ekle('engel', 'efatura-teyit', 'Kurumsal alıcı: alıcının e-Fatura kayıtlı kullanıcı olup olmadığını GİB’in “Kayıtlı Kullanıcılar” sorgusunda (ebelge.gib.gov.tr) VKN ile kontrol edip “Bilgileri düzelt” bölümünden işaretleyin. Belge türü varsayılmaz.');
    else if (t === 'kayitli' && b.isletmeEfatura !== false) ekle('engel', 'efatura-gerekli', `Alıcı e-Fatura kayıtlı kullanıcı${b.isletmeEfatura ? ' ve işletmeniz de e-Fatura kullanıcısı' : '; işletmenizin e-Fatura durumu Fatura ayarlarında girilmedi'}: bu durumda e-Arşiv değil e-Fatura düzenlenir. Faturayı e-Fatura olarak kesip “zaten kestiyseniz kaydedin” ile kaydedin; muhasebecinize danışın.`);
    else if (t === 'kayitli') ekle('bilgi', 'efatura-isletme', 'Alıcı e-Fatura kayıtlı kullanıcı, ancak işletmeniz e-Fatura kullanıcısı değil: e-Arşiv düzenlenir.');
    else ekle('bilgi', 'efatura-degil', 'Alıcının e-Fatura kayıtlı kullanıcı olmadığını teyit ettiniz: e-Arşiv düzenlenir.');
  }

  // İnternet satışı bilgileri (509 Sıra No'lu VUK GT): ödeme tarihi, taşıyıcı unvan/VKN, gönderim tarihi.
  // Taşıyıcı ve gönderim günü faturanın GİB'deki not alanına yazılmıyor (kısa not, 04.12 kararı); eksikliği aktarımı durdurmaz (13.12).
  const i = a.internet;
  if (i && !a.fatura) {
    if (!i.odemeTarihi) ekle('engel', 'odeme-tarihi', 'Ödeme tarihi siparişte bulunamadı.');
    if (!i.tasiyici) {
      if (i.kargoAdi) ekle('uyari', 'tasiyici-taninmadi', `Siparişteki kargo firması (“${i.kargoAdi}”) Kargo firmaları tablosunda yok. Tabloya unvan ve VKN’siyle ekleyin; başka bir firma varsayılmaz.`);
      else ekle('uyari', 'tasiyici-yok', 'Kargo firması henüz belli değil. Kanal kargo firmasını bildirince ya da “Bilgileri düzelt” bölümünden taşıyıcı seçince tamamlanır.');
    } else {
      const td = tasiyiciDurumu(i.tasiyici);
      if (td === 'eksik') ekle('uyari', 'tasiyici-eksik', `${i.tasiyici.ad}: ticari unvan ve VKN Kargo firmaları tablosunda eksik.`);
      else if (td === 'vkn-hatali') ekle('uyari', 'tasiyici-eksik', `${i.tasiyici.ad}: kayıtlı VKN’nin kontrol hanesi tutmuyor.`);
      else if (td === 'dogrulanmadi') ekle('uyari', 'tasiyici-dogrulanmadi', `${i.tasiyici.ad} unvan/VKN bilgisi kargo faturasıyla doğrulanmadı. Kargo firmaları tablosunda bir kargo faturanızla karşılaştırıp “Doğruladım” deyin.`);
      if (i.tasiyiciElle && i.kargoAdi) ekle('bilgi', 'tasiyici-elle', `Taşıyıcı elle seçildi (siparişte “${i.kargoAdi}” yazıyor).`);
    }
    if (i.gonderimGercek) {
      if (i.gonderimPlanli && i.gonderimPlanli !== i.gonderimGercek) ekle('bilgi', 'gonderim-gercek', `Gerçek gönderim tarihi (${gunYaz(i.gonderimGercek)}) planlanandan (${gunYaz(i.gonderimPlanli)}) farklı; faturaya gerçek tarih yazılır.`);
    } else if (i.gonderimPlanli) {
      ekle('bilgi', 'gonderim-planli', `Henüz kargoya verilmedi. Planlanan sevk günü ${gunYaz(i.gonderimPlanli)}; gerçek gün kargoya verilince siparişten gelir.`);
    } else {
      ekle('bilgi', 'gonderim-yok', 'Henüz kargoya verilmedi. Gönderim günü kargoya verilince siparişten gelir; faturayı şimdi GİB’e aktarabilirsiniz.');
    }
  }

  // Süre (VUK 231/5): fatura malın teslimi tarihinden itibaren en geç 7 gün içinde düzenlenir. Kargoya verildiyse süre o günden
  // sayılır; henüz verilmediyse sipariş tarihinden yalnız işletme uyarısı verilir (yasal sürenin başlangıcı muhasebeci teyidinde).
  if (!a.fatura) {
    const simdi = b.simdi ?? Date.now();
    const gonderim = a.internet?.gonderimGercek;
    if (gonderim) {
      const gun = Math.floor((simdi - Date.parse(gonderim + 'T00:00:00+03:00')) / 86_400_000);
      if (gun >= 7) ekle('uyari', 'sure', `Ürün ${gun} gün önce kargoya verildi: 7 günlük fatura düzenleme süresi dolmuş olabilir. Hemen kesin ve muhasebecinize bildirin.`);
      else if (gun >= 4) ekle('uyari', 'sure', `Ürün ${gun} gün önce kargoya verildi; fatura teslimden itibaren en geç 7 gün içinde düzenlenmeli (kalan ${7 - gun} gün).`);
    } else {
      const gun = Math.floor((simdi - Date.parse(a.tarih)) / 86_400_000);
      if (gun >= 4) ekle('uyari', 'sure', `Sipariş ${gun} gün önce verildi ve henüz kargoya verilmedi; faturayı kargoya vermeden önce kesmeye çalışın (yasal süre teslimden itibaren 7 gün).`);
    }
  }
  return k;
}

export const engelVar = (k: TaslakKontrol[]) => k.some((x) => x.seviye === 'engel');

const istanbulSaati = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', hourCycle: 'h23' });

/** Siparişin İstanbul saatine göre panelde GİB aktarımına hazır olacağı gün. */
export function faturaTaslakGunu(tarih: string): string | undefined {
  if (!/[T ]\d{2}:\d{2}/.test(tarih)) return undefined;
  const an = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(tarih) ? tarih : tarih + '+03:00');
  if (!Number.isFinite(an)) return undefined;
  const gun = finansGunu(an);
  return Number(istanbulSaati.format(an)) < 15
    ? gun
    : new Date(Date.parse(gun) + 86_400_000).toISOString().slice(0, 10);
}

/** Panelde onay adımı yoktur: faturanın içeriğini değiştirmeyen uyarı (süre, kısmi iade, taşıyıcı bilgisi) taslakta görünür ama aktarımı bekletmez */
const BEKLETMEYEN_UYARILAR = /^(sure|kismi-iade|tasiyici-.+)$/;

/** Doğrulama ve aktarım günü, aynı kuralla arka planda ve yönetici isteğinde değerlendirilir. */
export function faturaTaslakPlani(a: Pick<FaturaAdayi, 'tarih' | 'taslak' | 'internet'>, simdi = Date.now()) {
  const gun = faturaTaslakGunu(a.tarih);
  const bugun = finansGunu(simdi);
  const sorun = a.taslak.kontroller.find((k) => k.seviye === 'engel'
    || (k.seviye === 'uyari' && !BEKLETMEYEN_UYARILAR.test(k.kod)));
  return {
    gun,
    hazir: !!gun && gun <= bugun && !sorun,
    sorun: sorun?.mesaj ?? (!gun ? 'Siparişin saat bilgisi doğrulanamadı.' : undefined),
  };
}

/**
 * Uygun gün geldiğinde geçerli içerik sabitlenir. Açık GİB taslağı veya kesilmiş fatura yeniden hazırlanmaz.
 */
export const otoOnayaUygun = (a: Pick<FaturaAdayi, 'fatura' | 'taslak' | 'tarih' | 'internet'>, simdi = Date.now()) =>
  !a.fatura && (a.taslak.durum === 'inceleme' || a.taslak.durum === 'degisti'
    || (a.taslak.durum === 'onayli' && !a.taslak.kayit?.onay?.icerik))
  && faturaTaslakPlani(a, simdi).hazir
  && (!a.taslak.kayit?.gib || a.taslak.kayit.gib.durum === 'silindi');

/** GİB'e aktarıldıktan sonra siparişin fatura içeriği değişmiş: portaldaki imzasız taslak eski bilgiyi taşıyor. */
export const gibTaslagiEski = (a: Pick<FaturaAdayi, 'fatura' | 'taslak'>) =>
  !a.fatura && a.taslak.durum === 'degisti' && !!a.taslak.kayit?.gib && a.taslak.kayit.gib.durum !== 'silindi';

/** Faturalar ekranı ve İş Merkezi aynı grupları sayar. `hazir`: "GİB'e Aktar" düğmesi doğrudan çalışır, ayrıca onay istenmez. */
export function faturaAktarimGrubu(a: Pick<FaturaAdayi, 'fatura' | 'taslak' | 'tarih' | 'internet'>, simdi = Date.now()): 'gib' | 'eksik' | 'planli' | 'hazir' | undefined {
  if (a.fatura) return undefined;
  if (a.taslak.durum === 'gib') return 'gib';
  // Portalda eski içerikli taslak duruyor: yeniden aktarılmaz, önce portaldaki silinir. İş listesinden de düşmez.
  if (gibTaslagiEski(a)) return 'eksik';
  const plan = faturaTaslakPlani(a, simdi);
  if (plan.sorun) return 'eksik';
  if (!plan.hazir) return 'planli';
  return a.taslak.durum === 'onayli' || otoOnayaUygun(a, simdi) ? 'hazir' : undefined;
}

export function taslakDurumu(a: Pick<FaturaAdayi, 'fatura' | 'iade'>, kontroller: TaslakKontrol[], kayit: FaturaTaslakKaydi | undefined, ozet: string): TaslakDurumu {
  if (a.fatura && a.iade?.belgeGerekli) return 'iade-gerekli';
  if (a.fatura) return a.fatura.iletim.durum === 'hata' ? 'hata' : a.fatura.iletim.durum === 'bekliyor' ? 'iletilecek' : 'tamam';
  if (engelVar(kontroller)) return 'eksik';
  if (kayit?.onay) {
    if (kayit.onay.ozet !== ozet) return 'degisti';
    return kayit.gib && kayit.gib.ozet === ozet && kayit.gib.durum !== 'gonderiliyor' && kayit.gib.durum !== 'silindi' ? 'gib' : 'onayli';
  }
  return 'inceleme';
}

/**
 * Onay isteğinin denetimi. `formOzet`: kullanıcının ekranda gördüğü taslağın özeti (iki sekme / eşzamanlı değişiklik koruması).
 * Hata yoksa undefined döner.
 */
export function onayDenetimi(a: FaturaAdayi, formOzet: string, isaretler: string[]): string | undefined {
  if (a.fatura) return 'Bu siparişin faturası zaten kayıtlı; ikinci fatura için onay verilemez.';
  const t = a.taslak;
  if (engelVar(t.kontroller)) return 'Önce eksik/hatalı bilgileri tamamlayın: ' + t.kontroller.filter((x) => x.seviye === 'engel').map((x) => x.mesaj).join(' ');
  if (formOzet !== t.ozet) return 'Taslak siz incelerken değişti (sipariş güncellendi ya da başka bir sekmede düzeltildi). Yeni hâlini inceleyip tekrar onaylayın.';
  const eksik = gerekliKutular(t.kontroller).filter((kod) => !isaretler.includes(kod));
  if (eksik.length) return 'Onay için işaretleyin: ' + ONAY_KUTULARI.filter(([kod]) => eksik.includes(kod)).map(([, ad]) => ad).join(', ') + '.';
  return undefined;
}

/**
 * Fatura adresi metninin SONUNA eklenmiş il / ilçe adlarını çıkarır (QA-05): il ve ilçe faturaya ayrı alanlardan yazılır; Trendyol
 * "fullAddress"i ve web siparişindeki "adres İlçe/İl" biçimi bunları metnin sonunda da taşıdığı için faturada iki-üç kez görünüyordu
 * (ör. "… Daire 3 merkez sinop Merkez Sinop"). Yalnız sondaki tekrarlar silinir; metnin ortasındaki sözcüklere dokunulmaz,
 * geriye boş adres kalacaksa hiçbir şey silinmez.
 */
export function adresTemizle(adres: string, il?: string, ilce?: string): string {
  const sade = (x: string) => x.toLocaleLowerCase('tr').replace(/[.,;:()]/g, '').trim();
  const parcalar = (x?: string) => (x ?? '').split(/[\s/,-]+/).map(sade).filter(Boolean);
  const hedefler = [parcalar(il), parcalar(ilce)].filter((p) => p.length > 0);
  if (!adres || !hedefler.length) return adres;
  const sozcukler = [...adres.matchAll(/[^\s/,-]+/g)].map((m) => ({ s: sade(m[0]), bas: m.index! }));
  let son = sozcukler.length;
  for (let degisti = true; degisti && son > 0;) {
    degisti = false;
    for (const h of hedefler) {
      if (son - h.length < 1) continue; // en az bir sözcük kalsın
      if (h.every((p, i) => sozcukler[son - h.length + i]!.s === p)) { son -= h.length; degisti = true; }
    }
  }
  if (son === sozcukler.length) return adres;
  return adres.slice(0, sozcukler[son]!.bas).replace(/[\s,/-]+$/, '').trim() || adres;
}

export const DUZELTME_ALANLARI = {
  tip: 'Fatura türü', ad: 'Alıcı ad soyad', tckn: 'TC kimlik no', firma: 'Firma unvanı', vergiDairesi: 'Vergi dairesi',
  vergiNo: 'Vergi no', adres: 'Fatura adresi', il: 'İl', ilce: 'İlçe',
} as const satisfies Record<AliciAlani, string>;
export type AliciAlani = 'tip' | 'ad' | 'tckn' | 'firma' | 'vergiDairesi' | 'vergiNo' | 'adres' | 'il' | 'ilce';

/**
 * Düzeltme formunu okur ve doğrular. Yalnız etkin alıcıdan farklı olan alanlar döner (eski → yeni izi için).
 * TCKN/VKN biçimi burada reddedilir; kontrol hanesi uyarıları taslak kontrollerinde görünür.
 */
export function duzeltmeOku(form: (ad: string) => string | undefined, mevcut: Alici): { duzeltme: TaslakDuzeltme; degisenler: { alan: AliciAlani; eski: string; yeni: string }[] } {
  const al = (ad: string, en: number) => form(ad)?.replace(/\s+/g, ' ').trim().slice(0, en);
  const tipHam = form('tip');
  const tip = tipHam === 'kurumsal' || tipHam === 'bireysel' ? tipHam : mevcut.tip;
  const tcknHam = form('tckn') === undefined ? undefined : rakam(form('tckn'));
  const vnoHam = form('vergiNo') === undefined ? undefined : rakam(form('vergiNo'));
  if (tcknHam && tcknHam !== GENEL_TCKN && !/^\d{11}$/.test(tcknHam)) throw new Error('TC kimlik numarası 11 haneli olmalı (bilinmiyorsa boş bırakın).');
  if (vnoHam && !/^\d{10,11}$/.test(vnoHam)) throw new Error('Vergi numarası 10 ya da 11 haneli olmalı.');
  const yeni: Record<AliciAlani, string> = {
    tip, ad: al('ad', 200) ?? mevcut.ad, tckn: tcknHam === undefined ? (mevcut.tcknBilinmiyor ? '' : mevcut.tckn ?? '') : tcknHam === GENEL_TCKN ? '' : tcknHam,
    firma: al('firma', 200) ?? mevcut.firma ?? '', vergiDairesi: al('vergiDairesi', 120) ?? mevcut.vergiDairesi ?? '', vergiNo: vnoHam ?? mevcut.vergiNo ?? '',
    adres: form('adres')?.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, ', ').trim().slice(0, 500) ?? mevcut.adres,
    il: al('il', 60) ?? mevcut.il ?? '', ilce: al('ilce', 60) ?? mevcut.ilce ?? '',
  };
  const eski: Record<AliciAlani, string> = {
    tip: mevcut.tip, ad: mevcut.ad, tckn: mevcut.tcknBilinmiyor ? '' : (mevcut.tckn ?? ''),
    firma: mevcut.firma ?? '', vergiDairesi: mevcut.vergiDairesi ?? '', vergiNo: mevcut.vergiNo ?? '',
    adres: mevcut.adres, il: mevcut.il ?? '', ilce: mevcut.ilce ?? '',
  };
  // Adres, sonundaki il/ilçe tekrarı ayıklanmış hâliyle karşılaştırılır (form temiz adresle dolar; dokunulmadıysa değişiklik sayılmaz)
  yeni.adres = adresTemizle(yeni.adres, yeni.il, yeni.ilce);
  if (adresTemizle(eski.adres, eski.il, eski.ilce) === yeni.adres) yeni.adres = eski.adres;
  if (tip === 'kurumsal') yeni.tckn = eski.tckn; // kurumsalda TCKN alanı kullanılmaz; izde boş değişiklik oluşmasın
  // Bireysel faturada firma / vergi dairesi / vergi no ALICIYA ait değildir ve faturaya yazılmaz: bu alanlara yazılan (ör. yanlışlıkla
  // satıcının kendi unvanı ve vergi dairesi) kaydedilmez (QA-05). Satıcı bilgisi GİB portalındaki kayıttan gelir.
  if (tip === 'bireysel') { yeni.firma = eski.firma; yeni.vergiDairesi = eski.vergiDairesi; yeni.vergiNo = eski.vergiNo; }
  const duzeltme: TaslakDuzeltme = {};
  const degisenler: { alan: AliciAlani; eski: string; yeni: string }[] = [];
  for (const alan of Object.keys(DUZELTME_ALANLARI) as AliciAlani[]) {
    if (yeni[alan] === eski[alan]) continue;
    (duzeltme as Record<string, string>)[alan] = yeni[alan];
    degisenler.push({ alan, eski: eski[alan], yeni: yeni[alan] });
  }
  return { duzeltme, degisenler };
}

const KDV_ORANLARI = ['0', '1', '10', '20'];
/**
 * Taslağa özgü diğer düzeltmeler: satır KDV'si (elle doğrulama), planlanan sevk günü, taşıyıcı seçimi ve kanal tutarı teyidi.
 * Formda bulunmayan alan değişmez; boş değer "temizle" demektir.
 */
export function faturaBilgisiOku(form: (ad: string) => string | undefined, a: Pick<FaturaAdayi, 'satirlar' | 'toplam' | 'internet' | 'taslak'>): { duzeltme: TaslakDuzeltme; degisenler: { alan: string; eski: string; yeni: string }[] } {
  const d = a.taslak.kayit?.duzeltme ?? {};
  const duzeltme: TaslakDuzeltme = {};
  const degisenler: { alan: string; eski: string; yeni: string }[] = [];
  const kdv: Record<string, 0 | 1 | 10 | 20> = {};
  for (const s of a.satirlar) {
    if (!s.anahtar || s.kdvKaynak === 'siparis' || s.kdvKaynak === 'sabit') continue;
    const v = form('kdv:' + s.anahtar);
    if (!v) continue;
    if (!KDV_ORANLARI.includes(v)) throw new Error('KDV oranı %0, %1, %10 ya da %20 olmalı.');
    const oran = Number(v) as 0 | 1 | 10 | 20;
    if (s.kdvKaynak === 'elle' && s.kdvOrani === oran) continue;
    kdv[s.anahtar] = oran;
    degisenler.push({ alan: 'kdv', eski: `${s.ad}: %${s.kdvOrani}${s.kdvKaynak === 'varsayilan' ? ' (geçici)' : ''}`, yeni: `%${oran}` });
  }
  if (Object.keys(kdv).length) duzeltme.kdv = kdv;
  const plan = form('planliGonderim');
  if (plan !== undefined && plan !== (d.planliGonderim ?? '')) {
    if (plan && !/^\d{4}-\d{2}-\d{2}$/.test(plan)) throw new Error('Planlanan sevk gününü seçin.');
    (duzeltme as Record<string, unknown>).planliGonderim = plan;
    degisenler.push({ alan: 'planliGonderim', eski: d.planliGonderim ?? '', yeni: plan });
  }
  const tk = form('tasiyiciKod');
  if (tk !== undefined && tk !== (d.tasiyiciKod ?? '')) {
    if (tk && !/^[a-z0-9-]{2,40}$/.test(tk)) throw new Error('Geçersiz kargo firması.');
    duzeltme.tasiyiciKod = tk;
    degisenler.push({ alan: 'tasiyiciKod', eski: d.tasiyiciKod ?? '', yeni: tk });
  }
  const ef = form('efatura');
  if (ef !== undefined && ef !== '' && ef !== (d.efatura ?? '')) {
    if (ef !== 'kayitli' && ef !== 'kayitli-degil') throw new Error('e-Fatura durumunu seçin.');
    duzeltme.efatura = ef;
    degisenler.push({ alan: 'efatura', eski: d.efatura ?? '', yeni: ef === 'kayitli' ? 'e-Fatura kayıtlı' : 'e-Fatura kayıtlı değil' });
  }
  const teyit = form('kanalTutarTeyidi');
  if (teyit !== undefined && teyit !== '') {
    if (Number(teyit) !== a.toplam.genel) throw new Error('Teyit edilen tutar taslak toplamıyla aynı değil; sayfayı yenileyin.');
    if (d.kanalTutarTeyidi !== a.toplam.genel) {
      duzeltme.kanalTutarTeyidi = a.toplam.genel;
      degisenler.push({ alan: 'kanalTutarTeyidi', eski: d.kanalTutarTeyidi !== undefined ? String(d.kanalTutarTeyidi / 100) : '', yeni: String(a.toplam.genel / 100) + ' TL' });
    }
  }
  return { duzeltme, degisenler };
}

/** İzde gösterilen alan adları */
export const IZ_ALAN_ADLARI: Record<string, string> = {
  ...DUZELTME_ALANLARI, kdv: 'KDV oranı', planliGonderim: 'Planlanan sevk günü', tasiyiciKod: 'Taşıyıcı (elle)', kanalTutarTeyidi: 'Kanal tutarı teyidi', efatura: 'Alıcının e-Fatura durumu',
};
