/**
 * GİB e-Arşiv Portalı'na taslak aktarım paketi (yarı otomatik faturalandırma — 03.12.2026).
 *
 * Panel, ONAYLANMIŞ taslağın sabitlenmiş içeriğinden portalın "Fatura Oluştur" ekranının gönderdiği veriyi hazırlar. Bu veriyi
 * mağaza sahibinin kendi tarayıcısındaki eklenti (araclar/gib-eklentisi) GİB'e kendi açtığı oturumla, onun tıklamasıyla gönderir.
 * Sunucu GİB'e hiç bağlanmaz; GİB kullanıcı adı, şifresi, oturum anahtarı ya da SMS kodu bu uygulamaya hiç gelmez.
 * İmzalama (SMS onayı) portalda kullanıcıda kalır.
 *
 * Alan adları GİB portalının kendi ekranının kullandığı adlardır; resmî/yayımlanmış bir API değildir. Kaynak: açık kaynak
 * mlevent/fatura (MIT) kütüphanesindeki portal modeli, 2026 portal değişiklikleri dahil (ETTN'i artık GİB verir: faturaUuid boş).
 * Portal değişirse eklenti hata verir ya da sonucu "belirsiz" sayar; hiçbir durumda kendiliğinden ikinci taslak oluşturmaz.
 */
import type { TaslakIcerik } from './finans';
import { GENEL_TCKN, adresTemizle } from './faturaTaslak';

export const GIB_PAKET_SURUMU = 1;
export const GIB_ADRESLERI = {
  canli: 'https://earsivportal.efatura.gov.tr/intragiris.html',
  test: 'https://earsivportaltest.efatura.gov.tr/login.jsp',
} as const;

const tl = (kurus: number) => Math.round(kurus) / 100;
const yuvarla4 = (n: number) => Math.round(n * 10_000) / 10_000;
const noktali = (g: string) => g.split('-').reverse().join('.');
/** YYYY-MM-DD → portalın tarih biçimi dd/MM/yyyy */
const egikTarih = (g: string) => /^\d{4}-\d{2}-\d{2}$/.test(g) ? g.split('-').reverse().join('/') : '';

/** "Ayşe Nur Yılmaz" → ["Ayşe Nur", "Yılmaz"]; tek kelimede soyadı boş kalır (uydurulmaz) */
/** Türkçe baş harf büyük: "nebahat kayaoğlu" → "Nebahat Kayaoğlu" (işletme sahibinin isteği, 04.12) */
export const basHarfBuyuk = (x: string) => x.toLocaleLowerCase('tr').replace(/(^|[\s'-])(\p{L})/gu, (_, a: string, b: string) => a + b.toLocaleUpperCase('tr'));
export function adSoyad(ad: string): [string, string] {
  const p = basHarfBuyuk(ad.trim()).split(/\s+/).filter(Boolean);
  if (p.length < 2) return [p[0] ?? '', ''];
  return [p.slice(0, -1).join(' '), p.at(-1)!];
}

/**
 * Faturanın "Not" alanı: 509 Sıra No'lu VUK GT'nin internet satışı için istediği bilgiler + iade bölümü.
 * Ödeme/taşıyıcı/gönderim bilgisi eksikse yazılmaz (taslak zaten onaylanamaz).
 */
/**
 * Faturanın "Not" alanı — işletme sahibinin isteğiyle (04.12) yalnız kanal ve sipariş numarası: "Trendyol siparişi: 11906292820".
 * Uzun 509 internet satışı metni faturaNotuUzun'da kod olarak duruyor (muhasebeci isterse geri açılır).
 */
export function faturaNotu(i: TaslakIcerik): string {
  const kanal = i.kanal === 'trendyol' ? 'Trendyol' : i.kanal === 'hepsiburada' ? 'Hepsiburada' : 'alluluhome.com';
  return `${kanal} siparişi: ${i.siparisNo}`;
}
export function faturaNotuUzun(i: TaslakIcerik): string {
  const p = ['Bu satış internet üzerinden yapılmıştır.'];
  const n = i.internet;
  if (n) {
    p.push(`Satışın yapıldığı web adresi: ${n.webAdresi}.`, `Ödeme şekli: ${n.odemeSekli}.`);
    if (n.odemeTarihi) p.push(`Ödeme tarihi: ${noktali(n.odemeTarihi)}.`);
    if (n.tasiyiciUnvan) p.push(`Gönderiyi taşıyan: ${n.tasiyiciUnvan} (VKN ${n.tasiyiciVkn}).`);
    if (n.gonderimTarihi) p.push(`Malın gönderildiği tarih: ${noktali(n.gonderimTarihi)}.`);
  }
  p.push(`${i.aciklama}.`);
  p.push('İADE BÖLÜMÜ: İade edenin adı soyadı, adresi, imzası; iade edilen malın cinsi, miktarı, birim fiyatı ve tutarı (iade halinde doldurulup malla birlikte gönderilir).');
  return p.join(' ');
}

/**
 * İndirimli satırın GİB "iskonto" gösterimi (kuruş). Referans: imzasız zigon faturası — 4.000 TL liste, 2.700 TL satış, %10 KDV →
 * birim fiyat 3.636,37 · iskonto %32,50 = 1.181,82 · matrah 2.454,55 · KDV 245,45 · toplam 2.700,00.
 * Yöntem: matrah (KDV hariç satış) sabittir; oran = indirim / indirimsiz tutar (iki hane); fiyat ≈ matrah / (1 − oran), öyle seçilir ki
 * portalın kendi hesabı (fiyat × oran, kuruşa yuvarlı) tam olarak fiyat − matrah etsin ve birim fiyat × miktar = fiyat olsun.
 * Böyle bir fiyat yoksa (bölünemeyen çok adetli tutar) undefined döner: satır net fiyatla, iskontosuz yazılır (toplamlar aynıdır).
 */
export function satirIskontosu(haric: number, dahil: number, brut: number | undefined, adet: number):
  { fiyat: number; oran: number; iskonto: number; birimFiyat: number } | undefined {
  if (!brut || !Number.isFinite(brut) || brut <= dahil || dahil <= 0 || haric <= 0 || adet < 1) return undefined;
  const oran = Math.round(((brut - dahil) * 10_000) / brut) / 100;
  if (!(oran > 0 && oran < 100)) return undefined;
  const f0 = Math.round(haric / (1 - oran / 100));
  for (const fiyat of [f0, f0 + 1, f0 - 1, f0 + 2, f0 - 2]) {
    const iskonto = fiyat - haric;
    if (iskonto <= 0 || Math.round((fiyat * oran) / 100) !== iskonto) continue;
    const birimFiyat = yuvarla4(fiyat / 100 / adet);
    if (Math.round(birimFiyat * adet * 100) !== fiyat) continue;
    return { fiyat, oran, iskonto, birimFiyat };
  }
  return undefined;
}

/** Portalın taslak oluşturma verisi (tarih ve saat eklenti tarafından aktarım anında yazılır) */
export function gibFaturaVerisi(i: TaslakIcerik): Record<string, unknown> {
  const al = i.alici;
  const kurumsal = al.tip === 'kurumsal';
  const [adi, soyadi] = adSoyad(al.ad);
  let brutToplam = 0; let iskontoToplam = 0;
  const malHizmetTable = i.satirlar.map((s) => {
    const isk = satirIskontosu(s.haric, s.dahil, s.brut, s.adet);
    brutToplam += isk ? isk.fiyat : s.haric;
    iskontoToplam += isk ? isk.iskonto : 0;
    return {
      malHizmet: s.ad, miktar: s.adet, birim: 'C62',
      birimFiyat: isk ? isk.birimFiyat : yuvarla4(s.haric / 100 / s.adet), fiyat: tl(isk ? isk.fiyat : s.haric),
      iskontoArttm: 'İskonto', iskontoOrani: isk ? isk.oran : 0, iskontoTutari: isk ? tl(isk.iskonto) : 0, iskontoNedeni: isk ? 'Satış indirimi' : '',
      malHizmetTutari: tl(s.haric),
      kdvOrani: s.kdvOrani, kdvTutari: tl(s.kdv), vergininKdvTutari: 0, ozelMatrahTutari: 0, hesaplananotvtevkifatakatkisi: 0,
      // 06.12.2026: portalın kendi formunun gönderdiği satır alanları (mlevent/fatura satır modeli). Eksikken taslak oluşuyor
      // ama portalın "Düzenle" ekranı "bilgiler getirilemedi" diyordu. 07.12: bu biçimle oluşan 10 taslak (GIB…053–062) portalda
      // tek tek açıldı, KDV/matrah/toplam doğru. 061'deki "KDV 0,00" uyarısı oluşturmanın hemen ardındaki geri okumadan geliyordu
      // (portalda KDV doğruydu); eklenti artık farkta bekleyip yeniden okur.
      tevkifatKodu: 0, ozelMatrahNedeni: 0, gtip: '',
    };
  });
  // Sipariş numarası yazılıyorsa tarihi de yazılır (UBL'de sipariş referansı tarihsiz olamaz; boş tarih "Düzenle"yi bozuyordu).
  // Pazaryerinde ödeme tarihi = sipariş günü; web'de ödeme günü (siparişle aynı gün ya da sonrası).
  const siparisTarihi = i.internet?.odemeTarihi ? egikTarih(i.internet.odemeTarihi) : '';
  return {
    // faturaUuid GÖNDERİLMEZ: 2026'dan beri ETTN'i GİB verir; boş anahtar bile gönderilmez (mlevent/fatura da siler)
    belgeNumarasi: '', faturaTarihi: '', saat: '',
    paraBirimi: 'TRY', dovzTLkur: '0', faturaTipi: 'SATIS', hangiTip: '5000/30000',
    vknTckn: kurumsal ? (al.vergiNo ?? '') : (al.tckn || GENEL_TCKN),
    aliciUnvan: kurumsal ? (al.firma || al.ad) : '', aliciAdi: kurumsal ? '' : adi, aliciSoyadi: kurumsal ? '' : soyadi,
    binaAdi: '', binaNo: '', kapiNo: '', kasabaKoy: '', vergiDairesi: kurumsal ? (al.vergiDairesi ?? '') : '',
    ulke: 'Türkiye', bulvarcaddesokak: adresTemizle(al.adres, al.il, al.ilce), mahalleSemtIlce: al.ilce ?? '', sehir: al.il ?? '', postaKodu: '',
    tel: '', fax: '', eposta: '', websitesi: '',
    irsaliyeNumarasi: '', irsaliyeTarihi: '', siparisNumarasi: i.siparisNo, siparisTarihi,
    fisNo: '', fisTarihi: '', fisSaati: '', fisTipi: '', zRaporNo: '', okcSeriNo: '',
    iadeTable: [], malHizmetTable, tip: 'İskonto',
    matrah: tl(i.toplam.matrah), malhizmetToplamTutari: tl(brutToplam), toplamIskonto: tl(iskontoToplam),
    hesaplanankdv: tl(i.toplam.kdv), vergilerToplami: tl(i.toplam.kdv), vergilerDahilToplamTutar: tl(i.toplam.genel),
    toplamMasraflar: 0, odenecekTutar: tl(i.toplam.genel),
    not: faturaNotu(i),
  };
}

export type GibPaketi = {
  surum: number; kaynak: 'alluluhome'; anahtar: string; ozet: string; kanal: string; siparisNo: string;
  /** Eşleştirme için: alıcı kimlik no ve toplam (kuruş) */
  vknTckn: string; toplam: number; olusturma: string;
  fatura: Record<string, unknown>;
};

/** Onaylı taslaktan eklentiye verilecek paket. Yalnız onaylanmış (sabitlenmiş) içerikten üretilir. */
export function gibPaketi(anahtar: string, ozet: string, icerik: TaslakIcerik, simdi = new Date()): GibPaketi {
  const fatura = gibFaturaVerisi(icerik);
  return {
    surum: GIB_PAKET_SURUMU, kaynak: 'alluluhome', anahtar, ozet, kanal: icerik.kanal, siparisNo: icerik.siparisNo,
    vknTckn: String(fatura.vknTckn), toplam: icerik.toplam.genel, olusturma: simdi.toISOString(), fatura,
  };
}

/** GİB'in belge numarası biçimi (ör. GIB2026000000123) ve ETTN (UUID) doğrulaması — eklentiden gelen sonuç için */
export const gibBelgeNoGecerli = (s: string) => /^[A-Z0-9]{3}20\d{2}\d{9}$/.test(s);
export const ettnGecerli = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
