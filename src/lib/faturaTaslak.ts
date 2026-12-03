/**
 * Fatura taslağı — yarı otomatik faturalandırmanın 1. aşaması (03.12.2026).
 *
 * Akış: sipariş gelir → taslak siparişten kendiliğinden hesaplanır (alıcı, fatura adresi, kalemler, KDV, toplam) →
 * sistem eksik/hatalı bilgiyi kontrol eder → mağaza sahibi inceler, gerekirse alıcıyı düzeltir ve ONAYLAR →
 * GİB'de fatura kesilir (bu aşamada elle; 4. aşamada tarayıcı eklentisiyle taslak aktarımı) → numara kaydedilir → kanala iletilir.
 *
 * Taslak hiçbir yerde "kesilmiş fatura" sayılmaz: ciroya, KDV'ye, vergi ekranına yalnız kaydedilmiş fatura girer.
 * Onay, onaylanan içeriğin SHA-256 özetiyle sabitlenir; sipariş (ya da düzeltme) sonradan değişirse özet tutmaz, onay düşer.
 * Bu dosyadaki işlevler saftır (veritabanına dokunmaz) ve tests/fatura-taslak.mjs ile sınanır.
 */
import { createHash } from 'node:crypto';
import type { FaturaTaslakKaydi, TaslakDuzeltme, TaslakIcerik } from './finans';
import type { FaturaAdayi } from './faturaMerkezi';

/** Bireysel alıcının TCKN'si bilinmiyorsa e-Arşiv'de kullanılan genel numara (nihai tüketici) */
export const GENEL_TCKN = '11111111111';

export type KontrolSeviyesi = 'engel' | 'uyari' | 'bilgi';
export type TaslakKontrol = { kod: string; seviye: KontrolSeviyesi; mesaj: string };
export type TaslakDurumu = 'eksik' | 'inceleme' | 'degisti' | 'onayli' | 'iletilecek' | 'hata' | 'tamam';

/** Durum adı, rozet rengi ve sıradaki iş (ekranda yalnız bu tek iş gösterilir) */
export const TASLAK_DURUMLARI: Record<TaslakDurumu, { ad: string; ton: 'kirmizi' | 'turuncu' | 'mavi' | 'yesil' | 'gri'; is: string }> = {
  eksik: { ad: 'Eksik bilgi', ton: 'kirmizi', is: 'Eksik bilgiyi tamamlayın' },
  inceleme: { ad: 'Taslak hazır', ton: 'turuncu', is: 'İnceleyip onaylayın' },
  degisti: { ad: 'Onaydan sonra değişti', ton: 'turuncu', is: 'Yeniden inceleyip onaylayın' },
  onayli: { ad: 'Onaylandı', ton: 'mavi', is: 'GİB’de kesip numarasını kaydedin' },
  iletilecek: { ad: 'İletim bekliyor', ton: 'turuncu', is: 'Faturayı müşteriye / kanala iletin' },
  hata: { ad: 'İletim hatası', ton: 'kirmizi', is: 'İletimi yeniden deneyin' },
  tamam: { ad: 'Tamamlandı', ton: 'yesil', is: '' },
};

/** Onay formundaki dört kontrol kutusu (görseldeki sırayla) */
export const ONAY_KUTULARI = [
  ['alici', 'Alıcı ve fatura adresi doğru'],
  ['urunler', 'Ürünler ve adetler doğru'],
  ['tutar', 'KDV ve toplam tutar doğru'],
  ['mukerrer', 'Bu sipariş için daha önce fatura düzenlenmedi'],
] as const;

const rakam = (s?: string) => (s ?? '').replace(/\s+/g, '');

/** T.C. kimlik numarası kontrol haneleri */
export function tcknGecerli(t?: string): boolean {
  const s = rakam(t);
  if (!/^[1-9]\d{10}$/.test(s)) return false;
  const d = [...s].map(Number);
  const tek = d[0]! + d[2]! + d[4]! + d[6]! + d[8]!;
  const cift = d[1]! + d[3]! + d[5]! + d[7]!;
  if ((((tek * 7 - cift) % 10) + 10) % 10 !== d[9]) return false;
  return d.slice(0, 10).reduce((a, b) => a + b, 0) % 10 === d[10];
}

/** Vergi kimlik numarası (10 hane) kontrol hanesi */
export function vknGecerli(v?: string): boolean {
  const s = rakam(v);
  if (!/^\d{10}$/.test(s)) return false;
  const d = [...s].map(Number);
  let toplam = 0;
  for (let i = 0; i < 9; i++) {
    const t = (d[i]! + 9 - i) % 10;
    let x = (t * 2 ** (9 - i)) % 9;
    if (t !== 0 && x === 0) x = 9;
    toplam += x;
  }
  return (10 - (toplam % 10)) % 10 === d[9];
}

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
export function taslakIcerigi(a: Pick<FaturaAdayi, 'kanal' | 'siparisNo' | 'paketNo' | 'alici' | 'satirlar' | 'toplam' | 'aciklama'>): TaslakIcerik {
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
    satirlar: a.satirlar.map((s) => ({ ad: s.ad, adet: s.adet, kdvOrani: s.kdvOrani, dahil: s.dahil, haric: s.haric, kdv: s.kdv })),
    toplam: { matrah: a.toplam.matrah, kdv: a.toplam.kdv, genel: a.toplam.genel },
    aciklama: a.aciklama,
  };
  if (a.paketNo) icerik.paketNo = a.paketNo;
  return icerik;
}

export const icerikOzeti = (i: TaslakIcerik): string => createHash('sha256').update(JSON.stringify(i), 'utf8').digest('hex');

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
      ? 'Fatura adresi yok. Müşteriye sorup “Alıcıyı düzelt” ile girin.'
      : `Fatura adresi ${kanal} siparişinde gelmedi. Teslimat adresi kendiliğinden kullanılmaz: ${kanal} satıcı panelinden bakıp “Alıcıyı düzelt” ile girin.`);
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
        ekle('uyari', 'tutar-farki-kanal', `Taslak toplamı ${tl(a.toplam.genel)}, ${kanal}’un bildirdiği paket tutarı ${tl(a.py.toplam)}${iptal.length ? ' (iptal edilen kalemler nedeniyle olabilir)' : ''}. ${kanal} panelindeki faturalanacak tutarla karşılaştırın.`);
      }
    }
    if (iptal.length) ekle('bilgi', 'kismi-iptal', `${iptal.length} kalem iptal ya da iade edildiği için faturaya alınmadı.`);
    const kanalInd = a.py.kalemler.filter((x) => SATIS.has(x.durum)).reduce((t, x) => t + (x.kanalIndirimi ?? 0), 0);
    const satInd = a.py.kalemler.filter((x) => SATIS.has(x.durum)).reduce((t, x) => t + (x.saticiIndirimi ?? 0), 0);
    if (satInd > 0) ekle('bilgi', 'satici-indirimi', `Sizin indiriminiz (${tl(satInd)}) satır tutarlarından düşüldü.`);
    if (kanalInd > 0) {
      if (a.kanal === 'trendyol') ekle('bilgi', 'kanal-indirimi', `Trendyol’un karşıladığı ${tl(kanalInd)} indirim düşülmüş tutar faturalanır (Trendyol: paket tutarı = faturalanacak tutar). Bu indirimi Trendyol size hakedişte öder.`);
      else ekle('uyari', 'kanal-indirimi', `Hepsiburada’nın karşıladığı ${tl(kanalInd)} indirim var. Taslak müşterinin ödediği tutarla hazırlandı; Hepsiburada panelindeki faturalanacak tutarla karşılaştırın.`);
    }
    if ((b.paketSayisi ?? 1) > 1) ekle('bilgi', 'bolunmus-paket', `Bu sipariş ${b.paketSayisi} pakete bölünmüş. Bu taslak yalnız bu paketin kalemlerini içerir; her paket ayrı faturalanır.`);
  }
  if (a.web) {
    const ind = a.web.kalemler.reduce((t, x) => t + (x.indirim ?? 0), 0);
    if (ind > 0) ekle('bilgi', 'satici-indirimi', `Set / sepet indirimi (${tl(Math.round(ind * 100))}) satır tutarlarına dağıtılmış olarak faturalanır.`);
    if (a.web.kalemler.some((x) => (x.iadeAdet ?? 0) > 0)) ekle('uyari', 'kismi-iade', 'Bu siparişte kısmi iade var; taslak satılan tüm adetleri içerir. İade fatura kesilmeden önce olduysa adetleri muhasebecinizle teyit edin.');
  }

  // KDV oranı: sipariş anındaki orandan ya da kanal ilanından gelmediyse %20 varsayılır
  const varsayilan = a.satirlar.filter((s) => s.kdvKaynak === 'varsayilan');
  if (varsayilan.length) ekle('uyari', 'kdv-varsayilan', `${varsayilan.map((s) => s.ad).join(', ')} için KDV oranı kayıtlı değil; %20 varsayıldı. Doğruysa onaylayın.`);

  // Süre: genel kural teslimden itibaren en geç 7 gün. Teslim tarihi her kanalda bilinmediği için sipariş tarihinden uyarılır.
  if (!a.fatura) {
    const gun = Math.floor(((b.simdi ?? Date.now()) - Date.parse(a.tarih)) / 86_400_000);
    if (gun >= 7) ekle('uyari', 'sure', `Sipariş ${gun} gün önce verildi. Fatura teslimden itibaren en geç 7 gün içinde düzenlenmeli; geciktirmeyin.`);
    else if (gun >= 4) ekle('uyari', 'sure', `Sipariş ${gun} gün önce verildi; faturayı kargoya vermeden önce kesmeye çalışın (yasal süre teslimden itibaren 7 gün).`);
  }
  return k;
}

export const engelVar = (k: TaslakKontrol[]) => k.some((x) => x.seviye === 'engel');

export function taslakDurumu(a: Pick<FaturaAdayi, 'fatura'>, kontroller: TaslakKontrol[], kayit: FaturaTaslakKaydi | undefined, ozet: string): TaslakDurumu {
  if (a.fatura) return a.fatura.iletim.durum === 'hata' ? 'hata' : a.fatura.iletim.durum === 'bekliyor' ? 'iletilecek' : 'tamam';
  if (engelVar(kontroller)) return 'eksik';
  if (kayit?.onay) return kayit.onay.ozet === ozet ? 'onayli' : 'degisti';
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
  const eksik = ONAY_KUTULARI.filter(([kod]) => !isaretler.includes(kod));
  if (eksik.length) return 'Onay için dört kontrolü de işaretleyin: ' + eksik.map(([, ad]) => ad).join(', ') + '.';
  return undefined;
}

export const DUZELTME_ALANLARI = {
  tip: 'Fatura türü', ad: 'Alıcı ad soyad', tckn: 'TC kimlik no', firma: 'Firma unvanı', vergiDairesi: 'Vergi dairesi',
  vergiNo: 'Vergi no', adres: 'Fatura adresi', il: 'İl', ilce: 'İlçe',
} as const satisfies Record<keyof TaslakDuzeltme, string>;

/**
 * Düzeltme formunu okur ve doğrular. Yalnız etkin alıcıdan farklı olan alanlar döner (eski → yeni izi için).
 * TCKN/VKN biçimi burada reddedilir; kontrol hanesi uyarıları taslak kontrollerinde görünür.
 */
export function duzeltmeOku(form: (ad: string) => string | undefined, mevcut: Alici): { duzeltme: TaslakDuzeltme; degisenler: { alan: keyof TaslakDuzeltme; eski: string; yeni: string }[] } {
  const al = (ad: string, en: number) => form(ad)?.replace(/\s+/g, ' ').trim().slice(0, en);
  const tipHam = form('tip');
  const tip = tipHam === 'kurumsal' || tipHam === 'bireysel' ? tipHam : mevcut.tip;
  const tcknHam = rakam(form('tckn'));
  const vnoHam = rakam(form('vergiNo'));
  if (tcknHam && tcknHam !== GENEL_TCKN && !/^\d{11}$/.test(tcknHam)) throw new Error('TC kimlik numarası 11 haneli olmalı (bilinmiyorsa boş bırakın).');
  if (vnoHam && !/^\d{10,11}$/.test(vnoHam)) throw new Error('Vergi numarası 10 ya da 11 haneli olmalı.');
  const yeni: Required<{ [K in keyof TaslakDuzeltme]: string }> = {
    tip, ad: al('ad', 200) ?? mevcut.ad, tckn: tcknHam === GENEL_TCKN ? '' : tcknHam,
    firma: al('firma', 200) ?? mevcut.firma ?? '', vergiDairesi: al('vergiDairesi', 120) ?? mevcut.vergiDairesi ?? '', vergiNo: vnoHam,
    adres: form('adres')?.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, ', ').trim().slice(0, 500) ?? mevcut.adres,
    il: al('il', 60) ?? mevcut.il ?? '', ilce: al('ilce', 60) ?? mevcut.ilce ?? '',
  };
  const eski: Required<{ [K in keyof TaslakDuzeltme]: string }> = {
    tip: mevcut.tip, ad: mevcut.ad, tckn: mevcut.tcknBilinmiyor ? '' : (mevcut.tckn ?? ''),
    firma: mevcut.firma ?? '', vergiDairesi: mevcut.vergiDairesi ?? '', vergiNo: mevcut.vergiNo ?? '',
    adres: mevcut.adres, il: mevcut.il ?? '', ilce: mevcut.ilce ?? '',
  };
  if (tip === 'kurumsal') yeni.tckn = eski.tckn; // kurumsalda TCKN alanı kullanılmaz; izde boş değişiklik oluşmasın
  const duzeltme: TaslakDuzeltme = {};
  const degisenler: { alan: keyof TaslakDuzeltme; eski: string; yeni: string }[] = [];
  for (const alan of Object.keys(DUZELTME_ALANLARI) as (keyof TaslakDuzeltme)[]) {
    if (yeni[alan] === eski[alan]) continue;
    (duzeltme as Record<string, string>)[alan] = yeni[alan];
    degisenler.push({ alan, eski: eski[alan], yeni: yeni[alan] });
  }
  return { duzeltme, degisenler };
}
