/**
 * Kesilmiş faturanın panelde görünen aşaması: tek sözlük (GIB-FATURA-UX, 14.12.2026).
 * "Kanal kabul etti" ile "pakette görüldü" ayrı durumlardır; kabul, teslim sayılmaz. Yeni kural üretmez, kayıttaki iletim alanlarını adlandırır.
 */
import type { FaturaKaydi } from './finans';

export type FaturaAsamaKodu = 'iptal' | 'arsiv' | 'bekliyor' | 'isleniyor' | 'kontrol' | 'dogrulandi' | 'eposta' | 'elle' | 'kayitli' | 'deneme' | 'belirsiz' | 'duzeltme';
export type FaturaAsamasi = { kod: FaturaAsamaKodu; ad: string; renk: 'yesil' | 'mavi' | 'turuncu' | 'kirmizi' | 'gri'; aciklama: string };

const A = (kod: FaturaAsamaKodu, ad: string, renk: FaturaAsamasi['renk'], aciklama: string): FaturaAsamasi => ({ kod, ad, renk, aciklama });

export function faturaAsamasi(f: Pick<FaturaKaydi, 'kanal' | 'iptal' | 'iletim' | 'ek' | 'belge'>): FaturaAsamasi {
  const { durum, sonuc } = f.iletim;
  if (f.iptal) return A('iptal', 'İptal edildi', 'gri', 'Paneldeki kayıt iptal. GİB’deki resmî iptal ayrıca yapılır.');
  if (sonuc === 'isleniyor') return A('isleniyor', 'Kanal yanıtı bekleniyor', 'mavi', 'Gönderim sürüyor. Belgeyi yeniden göndermeyin.');
  if (durum === 'gonderildi') {
    if (sonuc === 'kanal') return A('dogrulandi', 'Doğrulandı', 'yesil', 'Fatura kanalın paketinde görünüyor.');
    if (f.kanal === 'web') return A('eposta', 'E-posta gönderildi', 'yesil', 'Müşterinin belgeyi açtığı doğrulanamaz.');
    if (sonuc === 'kabul') return A('kontrol', 'İletildi, kontrol bekliyor', 'mavi', 'Kanal kabul etti. Paket üzerinde henüz doğrulanamadı.');
    return A('kontrol', 'İletildi', 'yesil', 'Eski kayıt: pakette görünüp görünmediği kaydedilmemiş.');
  }
  if (durum === 'elle') return A('elle', 'Elle iletildi', 'yesil', 'Yüklediğinizi siz işaretlediniz.');
  if (durum === 'yok') return A('kayitli', 'Kaydedildi', 'gri', 'Bu fatura için iletim gerekmiyor.');
  if (durum === 'hata') {
    if (sonuc === 'gecici') return A('deneme', 'Sonraki deneme bekleniyor', 'turuncu', 'Geçici kesinti. Kendiliğinden yeniden denenir.');
    if (sonuc === 'kalici') return A('duzeltme', 'Düzenleme gerekiyor', 'kirmizi', 'Kanal isteği reddetti. Kaydı düzeltin.');
    return A('belirsiz', 'Doğrulanamadı', 'kirmizi', 'Sonuç bilinmiyor. Yeniden göndermeden önce kanaldaki paketi kontrol edin.');
  }
  if (!f.ek && !f.belge) return A('arsiv', 'Arşiv eksik', 'turuncu', 'İmzalı belge panele yüklenmedi; iletim başlamaz.');
  return A('bekliyor', 'İletim bekliyor', 'turuncu', 'Belge hazır, kanala gönderilecek.');
}
