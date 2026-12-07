/**
 * Web ödeme hunisi tanısı (STAB-01 Paket 7, 08.12.2026).
 *
 * PayTR başarısız ödeme bildiriminde `failed_reason_code` gönderir (dev.paytr.com › iFrame API › 2. adım).
 * Bu modül saf tutulur (node:crypto yok): sipariş merkezi, İş Merkezi ve testler aynı tabloyu kullanır.
 * Yalnız sipariş kaydında zaten olan veriden özet çıkarır; müşteri adı/kart verisi okunmaz, yeni izleme eklenmez.
 */
import type { Siparis } from './sema';

/** Müşterinin ödemede kaldığı adım: kart sahibinin doğrulaması, banka/kart kuralı, vazgeçme ya da entegrasyon */
export type OdemeAdimi = 'dogrulama' | 'banka' | 'vazgecti' | 'teknik';

export type PaytrHataAciklamasi = { kod: string; ad: string; adim: OdemeAdimi; aciklama: string };

/** PayTR belgesindeki tablo (4, 5 ve 7 belgede yok). Açıklamalar mağaza sahibinin müşteriye söyleyebileceği dildedir. */
export const PAYTR_HATA_KODLARI: Readonly<Record<string, Omit<PaytrHataAciklamasi, 'kod'>>> = {
  '0': { ad: 'Banka reddetti', adim: 'banka', aciklama: 'Banka ödemeyi onaylamadı (ör. kart limiti veya bakiyesi yetersiz). Ayrıntı PayTR mesajındadır.' },
  '1': { ad: '3D doğrulama yapılmadı', adim: 'dogrulama', aciklama: 'Müşteri doğrulama adımında telefon numarasını girmedi.' },
  '2': { ad: '3D SMS kodu hatalı', adim: 'dogrulama', aciklama: 'Müşteri bankanın SMS kodunu yanlış girdi.' },
  '3': { ad: 'Güvenlik kontrolü onaylanmadı', adim: 'banka', aciklama: 'Güvenlik kontrolünden onay çıkmadı ya da kontrol yapılamadı.' },
  '6': { ad: 'Müşteri ödeme sayfasından ayrıldı', adim: 'vazgecti', aciklama: 'Müşteri ödemeden vazgeçti ya da ödeme süresi içinde tamamlamadı.' },
  '8': { ad: 'Kart taksite uygun değil', adim: 'banka', aciklama: 'Bu kartla taksitli ödeme yapılamıyor.' },
  '9': { ad: 'Kartın işlem yetkisi yok', adim: 'banka', aciklama: 'Kart bu işlem için yetkili değil (ör. internet alışverişine kapalı).' },
  '10': { ad: '3D Secure zorunlu', adim: 'dogrulama', aciklama: 'Bu işlem 3D Secure ile yapılmalı.' },
  '11': { ad: 'Dolandırıcılık şüphesi', adim: 'banka', aciklama: 'PayTR işlemi riskli buldu; müşteriyi kontrol edin.' },
  '99': { ad: 'PayTR teknik hata', adim: 'teknik', aciklama: 'Entegrasyon hatası; PayTR ile iletişime geçin.' },
};

export function paytrHataAciklamasi(kod: string | undefined): PaytrHataAciklamasi {
  const k = (kod ?? '').trim();
  const bilinen = PAYTR_HATA_KODLARI[k];
  if (bilinen) return { kod: k, ...bilinen };
  return { kod: k, ad: k ? `PayTR kodu ${k}` : 'Neden bildirilmedi', adim: k ? 'banka' : 'teknik', aciklama: 'PayTR bu kodu belgesinde açıklamıyor; mesajı kontrol edin.' };
}

export const ODEME_ADIMI_ADLARI: Record<OdemeAdimi, string> = {
  dogrulama: '3D doğrulama', banka: 'Banka / kart', vazgecti: 'Müşteri vazgeçti', teknik: 'Teknik',
};

export type WebOdemeHunisi = {
  /** Kartla ödeme başlatılan (PayTR'ye yönlenen) gerçek siparişler; test ödemeleri sayılmaz */
  baslatilan: number;
  odendi: number;
  /** PayTR "başarısız" bildirdi; nedenleri adım ve koda göre */
  basarisiz: number;
  adimlar: Record<OdemeAdimi, number>;
  kodlar: { kod: string; ad: string; sayi: number }[];
  /** Süre doldu ama PayTR'den hiç bildirim gelmedi: müşteri ödeme penceresinde kaldı ya da kapattı */
  bildirimsiz: number;
  /** Süresi henüz dolmamış, ödeme bekleyen */
  bekleyen: number;
  /** Başarısız + bildirimsiz siparişlerin sepet toplamı (TL) */
  kayipTutar: number;
  /**
   * Tamamlanmayan ödemelerin kaç FARKLI kişiden geldiği (telefonun son 10 hanesi; yoksa e-posta). Aynı kişinin art arda
   * denemeleri (ör. mağaza sahibinin kendi denemesi) "5 müşteri kaybı" gibi görünmesin diye. Kimlik bilgisi dışarı verilmez.
   */
  kayipKisi: number;
};

const kisiAnahtari = (s: Pick<Siparis, 'musteri'>) =>
  (s.musteri.tel ?? '').replace(/\D/g, '').slice(-10) || (s.musteri.eposta ?? '').trim().toLocaleLowerCase('tr') || '?';

/**
 * Son `gun` gündeki kartlı web siparişlerinin ödeme hunisi. Yalnız sipariş kaydındaki PayTR alanlarını okur.
 * Ödenen sipariş sonradan iptal/iade edilse de burada "odendi" sayılır (huni ödeme adımını ölçer, satışı değil).
 */
export function webOdemeHunisi(siparisler: readonly Siparis[], simdi = Date.now(), gun = 30): WebOdemeHunisi {
  const sinir = simdi - gun * 86_400_000;
  const h: WebOdemeHunisi = {
    baslatilan: 0, odendi: 0, basarisiz: 0, adimlar: { dogrulama: 0, banka: 0, vazgecti: 0, teknik: 0 },
    kodlar: [], bildirimsiz: 0, bekleyen: 0, kayipTutar: 0, kayipKisi: 0,
  };
  const kayipKisiler = new Set<string>();
  const kodSay = new Map<string, number>();
  for (const s of siparisler) {
    const p = s.paytr;
    if (!p || p.test || !(Date.parse(s.tarih) >= sinir)) continue;
    h.baslatilan++;
    if (p.sonuc === 'odendi') { h.odendi++; continue; }
    if (p.sonuc === 'basarisiz') {
      h.basarisiz++;
      const a = paytrHataAciklamasi(p.hataKodu);
      h.adimlar[a.adim]++;
      kodSay.set(a.kod, (kodSay.get(a.kod) ?? 0) + 1);
      h.kayipTutar += s.toplam;
      kayipKisiler.add(kisiAnahtari(s));
      continue;
    }
    if (p.beklemeBitis > simdi) { h.bekleyen++; continue; }
    h.bildirimsiz++;
    h.kayipTutar += s.toplam;
    kayipKisiler.add(kisiAnahtari(s));
  }
  h.kodlar = [...kodSay].map(([kod, sayi]) => ({ kod, ad: paytrHataAciklamasi(kod).ad, sayi })).sort((a, b) => b.sayi - a.sayi);
  h.kayipTutar = Math.round(h.kayipTutar * 100) / 100;
  h.kayipKisi = kayipKisiler.size;
  return h;
}

/** İş Merkezi için tek satırlık döküm: "3 bildirimsiz terk · 2 banka/kart (Banka reddetti 2)" */
export function huniOzeti(h: WebOdemeHunisi): string {
  const parca: string[] = [];
  if (h.bildirimsiz) parca.push(`${h.bildirimsiz} sipariş ödeme penceresinde kaldı (PayTR'den sonuç gelmedi)`);
  for (const adim of ['vazgecti', 'dogrulama', 'banka', 'teknik'] as const) {
    if (!h.adimlar[adim]) continue;
    const kodlar = h.kodlar.filter((k) => paytrHataAciklamasi(k.kod).adim === adim).map((k) => `${k.ad} ${k.sayi}`).join(', ');
    parca.push(`${h.adimlar[adim]} ${ODEME_ADIMI_ADLARI[adim].toLocaleLowerCase('tr')} (${kodlar})`);
  }
  return parca.join(' · ');
}
