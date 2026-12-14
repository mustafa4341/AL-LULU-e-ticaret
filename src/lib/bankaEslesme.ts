/**
 * Ödeme bildirimi ile banka hareketinin karşılaştırılması (P0 hakediş ve banka eşlemesi, 14.12.2026). YALNIZ okur; kayıt değiştirmez, dönem kapatmaz.
 *  - Banka referansında ödeme kimliği geçiyorsa eşleşme kanıtlıdır; tutar eksikse kalan bakiye açık kalır (kısmi ödeme).
 *  - Yalnız tutar ve tarih tutuyorsa adaydır, elle incelenir. Birden çok olasılık varsa seçim yapılmaz.
 *  - Bir banka hareketi en fazla bir bildirime sayılır.
 */
import type { Tahsilat } from './finans';

export type OdemeBildirimi = { kanal: 'trendyol' | 'hepsiburada'; tarih: string; tutar: number; kimlik: string };
export type EslesmeDurumu = 'eslesti' | 'kismi' | 'fazla' | 'aday' | 'coklu' | 'bekliyor';
export type OdemeEslesmesi = OdemeBildirimi & { durum: EslesmeDurumu; hareketler: Tahsilat[]; gelen: number; kalan: number };

const sade = (v?: string) => (v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const gunFarki = (a: string, b: string) => (Date.parse(a) - Date.parse(b)) / 86_400_000;
/** Havale en fazla 1 gün önce (valör), 7 gün sonra hesaba geçmiş sayılır; yalnız aday aramada kullanılır */
const YAKIN = (bildirim: string, hareket: string) => { const f = gunFarki(hareket, bildirim); return f >= -1 && f <= 7; };

export function odemeEslesmeleri(bildirimler: OdemeBildirimi[], tahsilatlar: Tahsilat[]): { satirlar: OdemeEslesmesi[]; sahipsiz: Tahsilat[] } {
  const bos = new Set(tahsilatlar.filter((t) => t.kanal === 'trendyol' || t.kanal === 'hepsiburada'));
  const sirali = [...bildirimler].sort((a, b) => a.tarih.localeCompare(b.tarih));
  const sonuc = new Map<OdemeBildirimi, OdemeEslesmesi>();
  // 1) Kimliği tutanlar (kısa kimlik rastlantıyla eşleşmesin diye en az 5 karakter)
  for (const b of sirali) {
    const kimlik = sade(b.kimlik); if (kimlik.length < 5) continue;
    const h = [...bos].filter((t) => t.kanal === b.kanal && (sade(t.referans).includes(kimlik) || sade(t.aciklama).includes(kimlik)));
    if (!h.length) continue;
    for (const t of h) bos.delete(t);
    const gelen = h.reduce((n, t) => n + t.tutar, 0); const kalan = b.tutar - gelen;
    sonuc.set(b, { ...b, hareketler: h, gelen, kalan, durum: kalan === 0 ? 'eslesti' : kalan > 0 ? 'kismi' : 'fazla' });
  }
  // 2) Yalnız tutar + yakın tarih: aday
  for (const b of sirali) {
    if (sonuc.has(b)) continue;
    const h = [...bos].filter((t) => t.kanal === b.kanal && t.tutar === b.tutar && YAKIN(b.tarih, t.tarih));
    if (h.length === 1) bos.delete(h[0]!);
    sonuc.set(b, { ...b, hareketler: h, gelen: 0, kalan: b.tutar, durum: h.length === 1 ? 'aday' : h.length > 1 ? 'coklu' : 'bekliyor' });
  }
  return { satirlar: [...sonuc.values()].sort((a, b) => b.tarih.localeCompare(a.tarih)), sahipsiz: [...bos] };
}

export const ESLESME_ADI: Record<EslesmeDurumu, [string, 'yesil' | 'turuncu' | 'kirmizi' | 'mavi' | 'gri', string]> = {
  eslesti: ['Eşleşti', 'yesil', 'Banka referansı ve tutar tutuyor.'],
  kismi: ['Kısmi ödeme', 'turuncu', 'Banka referansı tutuyor, tutarın bir kısmı gelmiş. Kalan açık durur.'],
  fazla: ['Fazla ödeme', 'kirmizi', 'Banka referansı tutuyor, gelen tutar bildirilenden fazla.'],
  aday: ['Olası eşleşme', 'mavi', 'Tutar ve tarih yakın, referans yok. Dekonttan doğrulayın.'],
  coklu: ['Elle inceleyin', 'turuncu', 'Aynı tutarda birden çok banka hareketi var.'],
  bekliyor: ['Banka bekleniyor', 'gri', 'Bu ödemeye ait banka hareketi bulunamadı.'],
};
