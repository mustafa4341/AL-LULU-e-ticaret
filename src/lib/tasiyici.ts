/**
 * Kargo firmaları (taşıyıcılar) — faturadaki "gönderiyi taşıyanın unvanı ve VKN'si" için tek merkez (03.12.2026).
 *
 * 509 Sıra No'lu VUK Genel Tebliği: internet üzerinden mal satışında e-Arşiv faturada gönderiyi taşıyanın adı soyadı/unvanı ve
 * VKN/TCKN bilgisi bulunur. Bu bilgi siparişe atanan GERÇEK taşıyıcıdan gelir; kanal için sabit firma varsayılmaz, bilinmeyen
 * firma başka bir firmaya (ör. DHL'e) yuvarlanmaz. Varsayılan listede yalnız eşleşme adları vardır; unvan/VKN yalnız kullanıcının
 * verdiği kaynaklı bilgiden gelir ve kargo faturasıyla doğrulanana kadar fatura onayı verilmez.
 */
import type { Finans, Tasiyici } from './finans';
import { tcknGecerli, vknGecerli } from './kimlikNo';

export const VARSAYILAN_TASIYICILAR: Tasiyici[] = [
  {
    kod: 'dhl-ecommerce', ad: 'DHL eCommerce (MNG Kargo)', adlar: ['dhl', 'mng'],
    unvan: 'MNG KARGO YURTİÇİ VE YURTDIŞI TAŞIMACILIK ANONİM ŞİRKETİ', vkn: '6080712084', vergiDairesi: 'Büyük Mükellefler Vergi Dairesi',
    kaynak: 'Mağaza sahibinin ilettiği bilgi (03.12.2026). Unvan: DHL eCommerce taşıma sözleşmesi ve iletişim sayfası ("MNG Kargo Yurtiçi ve Yurtdışı Taşımacılık A.Ş."). VKN ve vergi dairesi bu sayfalarda yazmıyor; Ulaştırma ve Altyapı Bakanlığı yetki belgesi listesinden bildirildi. Kargo faturasıyla karşılaştırılmadı.',
  },
  { kod: 'trendyol-express', ad: 'Trendyol Express', adlar: ['trendyolexpress'], unvan: '', vkn: '', vergiDairesi: '', kaynak: '' },
  { kod: 'hepsijet', ad: 'hepsiJET', adlar: ['hepsijet'], unvan: '', vkn: '', vergiDairesi: '', kaynak: '' },
  { kod: 'aras', ad: 'Aras Kargo', adlar: ['aras'], unvan: '', vkn: '', vergiDairesi: '', kaynak: '' },
  { kod: 'yurtici', ad: 'Yurtiçi Kargo', adlar: ['yurtici'], unvan: '', vkn: '', vergiDairesi: '', kaynak: '' },
  { kod: 'surat', ad: 'Sürat Kargo', adlar: ['surat'], unvan: '', vkn: '', vergiDairesi: '', kaynak: '' },
  { kod: 'ptt', ad: 'PTT Kargo', adlar: ['pttkargo', 'ptt'], unvan: '', vkn: '', vergiDairesi: '', kaynak: '' },
  { kod: 'kolay-gelsin', ad: 'Kolay Gelsin', adlar: ['kolaygelsin'], unvan: '', vkn: '', vergiDairesi: '', kaynak: '' },
];

/** Türkçe harfleri sadeleştirip harf/rakam dışını atar: "Yurtiçi Kargo Marketplace" → "yurticikargomarketplace" */
export const kargoAdiSade = (s?: string) => (s ?? '').toLocaleLowerCase('tr')
  .replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c')
  .replace(/[^a-z0-9]/g, '');

/** Varsayılan liste + kayıtlı değişiklikler (kayıtlı olan aynı koddaki varsayılanın yerine geçer) */
export function tasiyiciListesi(f: Pick<Finans, 'tasiyicilar'>): Tasiyici[] {
  const kayitli = new Map((f.tasiyicilar ?? []).map((t) => [t.kod, t]));
  const liste = VARSAYILAN_TASIYICILAR.map((t) => kayitli.get(t.kod) ?? t);
  for (const t of f.tasiyicilar ?? []) if (!VARSAYILAN_TASIYICILAR.some((v) => v.kod === t.kod)) liste.push(t);
  return liste;
}

/** Siparişteki kargo adından taşıyıcı. Eşleşme yoksa undefined (başka bir firmaya yuvarlanmaz). */
export function tasiyiciBul(liste: Tasiyici[], kargoAdi?: string): Tasiyici | undefined {
  const sade = kargoAdiSade(kargoAdi);
  if (!sade) return undefined;
  return liste.find((t) => t.kod === sade || t.adlar.some((a) => { const x = kargoAdiSade(a); return x.length >= 2 && sade.includes(x); }));
}

export type TasiyiciDurumu = 'tamam' | 'dogrulanmadi' | 'eksik' | 'vkn-hatali';
export function tasiyiciDurumu(t: Tasiyici): TasiyiciDurumu {
  if (!t.unvan.trim() || !t.vkn) return 'eksik';
  if (t.vkn.length === 10 ? !vknGecerli(t.vkn) : !tcknGecerli(t.vkn)) return 'vkn-hatali';
  return t.dogrulama ? 'tamam' : 'dogrulanmadi';
}
export const TASIYICI_DURUM_ADLARI: Record<TasiyiciDurumu, [string, 'yesil' | 'turuncu' | 'kirmizi']> = {
  tamam: ['Kargo faturasıyla doğrulandı', 'yesil'],
  dogrulanmadi: ['Doğrulanmadı', 'turuncu'],
  eksik: ['Unvan / VKN eksik', 'kirmizi'],
  'vkn-hatali': ['VKN kontrol hanesi tutmuyor', 'kirmizi'],
};
