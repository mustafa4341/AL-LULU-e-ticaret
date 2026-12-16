/**
 * Finans ekranlarının görünüm yardımcıları (bölüm 6, 15.12.2026). YENİ HESAP YOK: satış defteri satırları kanal ve kesinliğe göre
 * gruplanır, toplamlar `defterToplami` ile alınır (Satış ve Kârlılık, Excel ve PDF ile aynı sonuç).
 * Kâr ≠ hakediş ≠ banka tahsilatı: bu dosya yalnız satış defterini (kâr tarafını) gruplar.
 */
import { defterToplami, type DefterKanali, type DefterSatiri, type DefterToplami } from './satisDefteri';

export const KANAL_SIRASI = ['trendyol', 'hepsiburada', 'web'] as const satisfies readonly DefterKanali[];

export type KanalPerformansi = DefterToplami & { kanal: DefterKanali; kesinSatir: number; tahminiSatirSayisi: number; eksikSatirSayisi: number };

/** Kanal başına satış, maliyet, kesinti, ürün kârı ve marj (yalnız satırı olan kanallar). */
export function kanalPerformansi(defter: readonly DefterSatiri[]): KanalPerformansi[] {
  return KANAL_SIRASI.map((kanal) => {
    const l = defter.filter((r) => r.kanal === kanal);
    const satis = l.filter((r) => r.tur === 'satis');
    return {
      kanal, ...defterToplami(l),
      kesinSatir: satis.filter((r) => r.durum === 'kesin').length,
      tahminiSatirSayisi: satis.filter((r) => r.durum === 'tahmini').length,
      eksikSatirSayisi: satis.filter((r) => r.durum === 'eksik').length,
    };
  }).filter((k) => k.satir > 0);
}

export type Kesinlik = { tur: 'kesin' | 'tahmini' | 'eksik'; kesin: number; tahmini: number; eksik: number; metin: string };

/**
 * Bir kâr tutarının kesinliği: hepsi ekstreyle kesinleştiyse "Kesin"; ekstresi gelmeyen satış varsa "Tahmini";
 * hiç hesaplanabilen satış yoksa "Eksik bilgi". Eksik satırlar toplama katılmaz, metinde ayrıca yazılır.
 */
export function kesinlik(defter: readonly DefterSatiri[]): Kesinlik {
  const satis = defter.filter((r) => r.tur === 'satis');
  const kesin = satis.filter((r) => r.durum === 'kesin').length;
  const tahmini = satis.filter((r) => r.durum === 'tahmini').length;
  const eksik = satis.filter((r) => r.durum === 'eksik').length;
  const tur = kesin + tahmini === 0 ? (eksik ? 'eksik' : 'kesin') : tahmini > 0 ? 'tahmini' : 'kesin';
  const metin = tur === 'tahmini' ? `Tahmini · ${tahmini} satış ekstre bekliyor` : tur === 'eksik' ? 'Eksik bilgi' : 'Kesin';
  return { tur, kesin, tahmini, eksik, metin };
}

/** Marj gösterimi: hesaplanamıyorsa "—" (sıfır gösterilmez). */
export const marjYaz = (kar: number, gelir: number) => gelir > 0 ? (kar < 0 ? '−' : '') + '%' + (Math.abs(Math.round((kar / gelir) * 1000)) / 10).toLocaleString('tr-TR') : '—';
