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
import { GENEL_TCKN } from './faturaTaslak';

export const GIB_PAKET_SURUMU = 1;
export const GIB_ADRESLERI = {
  canli: 'https://earsivportal.efatura.gov.tr/intragiris.html',
  test: 'https://earsivportaltest.efatura.gov.tr/login.jsp',
} as const;

const tl = (kurus: number) => Math.round(kurus) / 100;
const yuvarla4 = (n: number) => Math.round(n * 10_000) / 10_000;
const noktali = (g: string) => g.split('-').reverse().join('.');

/** "Ayşe Nur Yılmaz" → ["Ayşe Nur", "Yılmaz"]; tek kelimede soyadı boş kalır (uydurulmaz) */
export function adSoyad(ad: string): [string, string] {
  const p = ad.trim().split(/\s+/).filter(Boolean);
  if (p.length < 2) return [p[0] ?? '', ''];
  return [p.slice(0, -1).join(' '), p.at(-1)!];
}

/**
 * Faturanın "Not" alanı: 509 Sıra No'lu VUK GT'nin internet satışı için istediği bilgiler + iade bölümü.
 * Ödeme/taşıyıcı/gönderim bilgisi eksikse yazılmaz (taslak zaten onaylanamaz).
 */
export function faturaNotu(i: TaslakIcerik): string {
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

/** Portalın taslak oluşturma verisi (tarih ve saat eklenti tarafından aktarım anında yazılır) */
export function gibFaturaVerisi(i: TaslakIcerik): Record<string, unknown> {
  const al = i.alici;
  const kurumsal = al.tip === 'kurumsal';
  const [adi, soyadi] = adSoyad(al.ad);
  const malHizmetTable = i.satirlar.map((s) => {
    const fiyat = tl(s.haric);
    return {
      malHizmet: s.ad, miktar: s.adet, birim: 'C62', birimFiyat: yuvarla4(s.haric / 100 / s.adet), fiyat,
      iskontoArttm: 'İskonto', iskontoOrani: 0, iskontoTutari: 0, iskontoNedeni: '', malHizmetTutari: fiyat,
      kdvOrani: s.kdvOrani, kdvTutari: tl(s.kdv), vergininKdvTutari: 0, ozelMatrahTutari: 0, hesaplananotvtevkifatakatkisi: 0,
    };
  });
  return {
    faturaUuid: '', belgeNumarasi: '', faturaTarihi: '', saat: '',
    paraBirimi: 'TRY', dovzTLkur: '0', faturaTipi: 'SATIS', hangiTip: '5000/30000',
    vknTckn: kurumsal ? (al.vergiNo ?? '') : (al.tckn || GENEL_TCKN),
    aliciUnvan: kurumsal ? (al.firma || al.ad) : '', aliciAdi: kurumsal ? '' : adi, aliciSoyadi: kurumsal ? '' : soyadi,
    binaAdi: '', binaNo: '', kapiNo: '', kasabaKoy: '', vergiDairesi: kurumsal ? (al.vergiDairesi ?? '') : '',
    ulke: 'Türkiye', bulvarcaddesokak: al.adres, mahalleSemtIlce: al.ilce ?? '', sehir: al.il ?? '', postaKodu: '',
    tel: '', fax: '', eposta: '', websitesi: '',
    irsaliyeNumarasi: '', irsaliyeTarihi: '', siparisNumarasi: i.siparisNo, siparisTarihi: '',
    fisNo: '', fisTarihi: '', fisSaati: '', fisTipi: '', zRaporNo: '', okcSeriNo: '',
    iadeTable: [], malHizmetTable, tip: 'İskonto',
    matrah: tl(i.toplam.matrah), malhizmetToplamTutari: tl(i.toplam.matrah), toplamIskonto: 0,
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
