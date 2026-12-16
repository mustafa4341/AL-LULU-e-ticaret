/**
 * Ödeme bildirimi ile banka hareketinin karşılaştırılması (P0 hakediş ve banka eşlemesi, 14.12.2026). YALNIZ okur; kayıt değiştirmez, dönem kapatmaz.
 *  - Banka referansında tek bir tam ödeme kimliği varsa eşleşme kanıtlıdır; tutar eksikse kalan bakiye açık kalır (kısmi ödeme).
 *  - Yalnız tutar ve tarih tutuyorsa adaydır, elle incelenir. Birden çok olasılık varsa seçim yapılmaz.
 *  - Bir banka hareketi en fazla bir bildirime sayılır.
 */
import type { Tahsilat } from './finans';

export type OdemeBildirimi = { kanal: 'trendyol' | 'hepsiburada'; tarih: string; tutar: number; kimlik: string };
export type EslesmeDurumu = 'eslesti' | 'kismi' | 'fazla' | 'aday' | 'coklu' | 'bekliyor';
export type OdemeEslesmesi = OdemeBildirimi & { durum: EslesmeDurumu; hareketler: Tahsilat[]; adaylar: Tahsilat[]; gelen: number; kalan: number };

const sade = (v?: string) => (v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const gunFarki = (a: string, b: string) => (Date.parse(a) - Date.parse(b)) / 86_400_000;
/** Havale en fazla 1 gün önce (valör), 7 gün sonra hesaba geçmiş sayılır; yalnız aday aramada kullanılır */
const YAKIN = (bildirim: string, hareket: string) => { const f = gunFarki(hareket, bildirim); return f >= -1 && f <= 7; };

export function odemeEslesmeleri(bildirimler: OdemeBildirimi[], tahsilatlar: Tahsilat[]): { satirlar: OdemeEslesmesi[]; sahipsiz: Tahsilat[] } {
  // Kimlik alanı ve açıklama bağımsız. "EFT ODM-77001" ve "odm 77001"
  // geçerli, ama ODM77001, ODM770010 veya XODM77001 içinde aranmaz.
  const hareketler = [...new Set(tahsilatlar.filter(t => t.kanal === 'trendyol' || t.kanal === 'hepsiburada'))];
  const kimlikler = new Map<string, OdemeBildirimi[]>();
  for (const b of bildirimler) {
    const id = sade(b.kimlik);
    if (id.length < 5) continue;
    const k = b.kanal + ':' + id;
    if (!kimlikler.has(k)) kimlikler.set(k, []);
    kimlikler.get(k)!.push(b);
  }
  const kesin = new Map<OdemeBildirimi, Tahsilat[]>();
  const ortak = new Map<OdemeBildirimi, Tahsilat[]>();
  const serbest: Tahsilat[] = [];
  const ekle = (m: Map<OdemeBildirimi, Tahsilat[]>, b: OdemeBildirimi, t: Tahsilat) => {
    if (!m.has(b)) m.set(b, []);
    m.get(b)!.push(t);
  };
  for (const t of hareketler) {
    const sahip = new Set<OdemeBildirimi>();
    for (const alan of [t.referans, t.aciklama]) {
      const parca = (alan ?? '').toLowerCase().match(/[\p{L}\p{N}]+(?:[-_.][\p{L}\p{N}]+)*/gu) ?? [];
      const ara = (deger: string) => {
        if (!/^[a-z0-9._-]+$/.test(deger)) return;
        for (const b of kimlikler.get(t.kanal + ':' + sade(deger)) ?? []) sahip.add(b);
      };
      parca.forEach((deger, i) => {
        ara(deger);
        const devam = parca[i + 1];
        if (devam && /^[a-z]+$/.test(deger) && /^\d+$/.test(devam)) ara(deger + devam);
      });
    }
    if (sahip.size === 0) serbest.push(t);
    for (const b of sahip) ekle(sahip.size === 1 ? kesin : ortak, b, t);
  }
  // İki yönde de tek aday gerektirir. Tarih sırası olası bir eşleşmeyi tüketemez.
  const aday = new Map<OdemeBildirimi, Tahsilat[]>();
  const sahipsiz: Tahsilat[] = [];
  for (const t of serbest) {
    const olasi = bildirimler.filter(b => !kesin.has(b) && !ortak.has(b) &&
      t.kanal === b.kanal && t.tutar === b.tutar && YAKIN(b.tarih, t.tarih));
    if (!olasi.length) sahipsiz.push(t);
    for (const b of olasi) ekle(olasi.length === 1 ? aday : ortak, b, t);
  }
  const satirlar = bildirimler.map((b): OdemeEslesmesi => {
    const dogrulanan = kesin.get(b) ?? [];
    const olasi = [...(ortak.get(b) ?? []), ...(aday.get(b) ?? [])];
    const gelen = dogrulanan.reduce((n, t) => n + t.tutar, 0);
    const kalan = b.tutar - gelen;
    const durum = ortak.has(b) || olasi.length > 1 ? 'coklu'
      : dogrulanan.length ? (kalan === 0 ? 'eslesti' : kalan > 0 ? 'kismi' : 'fazla')
      : olasi.length ? 'aday' : 'bekliyor';
    return { ...b, hareketler: dogrulanan, adaylar: olasi, gelen, kalan, durum };
  });
  return { satirlar: satirlar.sort((a, b) => b.tarih.localeCompare(a.tarih)), sahipsiz };
}

export const ESLESME_ADI: Record<EslesmeDurumu, [string, 'yesil' | 'turuncu' | 'kirmizi' | 'mavi' | 'gri', string]> = {
  eslesti: ['Eşleşti', 'yesil', 'Banka referansı ve tutar tutuyor.'],
  kismi: ['Kısmi ödeme', 'turuncu', 'Banka referansı tutuyor, tutarın bir kısmı gelmiş. Kalan açık durur.'],
  fazla: ['Fazla ödeme', 'kirmizi', 'Banka referansı tutuyor, gelen tutar bildirilenden fazla.'],
  aday: ['Olası eşleşme', 'mavi', 'Tutar ve tarih yakın. Tam kimlik doğrulanamadı. Dekonttan doğrulayın.'],
  coklu: ['Elle inceleyin', 'turuncu', 'Birden fazla olasılık var. Aday tutarları bakiyeden düşülmedi.'],
  bekliyor: ['Banka bekleniyor', 'gri', 'Bu ödemeye ait banka hareketi bulunamadı.'],
};
