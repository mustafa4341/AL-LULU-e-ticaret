/**
 * Kanal panelinde (ör. Trendyol satıcı paneli) elle yapılan fiyat / stok değişikliklerini siteye alma (29.11.2026).
 *
 * Mağaza sahibinin isteği: Trendyol'da fiyatı ya da stoğu kendisi değiştirince sistem bunu geri ezmesin, panele ve
 * sitedeki ortak stoğa yansıtsın; böylece site, Trendyol ve diğer kanallar aynı adedi gösterir.
 *
 * Fiyat: kanalda okunan fiyat bir önceki okumadan, bizim gönderdiğimiz fiyattan ve (gönderimden hemen sonra) gönderim
 *   öncesi fiyattan farklıysa kanal tarafında değişmiştir → ürünün kanala özel fiyatı olur (takip açıksa da geri çekilmez).
 * Stok: siparişler de kanal stoğunu düşürdüğü için tek okumaya güvenilmez. İlk okumada "aday" olur ve o ilana stok
 *   gönderilmez; en az DIS_STOK_ONAY_MS sonra (aradaki siparişler aktarılmışken) aynı adet yine okunur ve ortak stoktan
 *   farklıysa fark sitedeki stoğa eklenir/çıkarılır. Sipariş düşüşüyse aktarım sonrası adetler eşitlenir, aday silinir.
 */
import type { KanalAyari } from './pazaryeri';

type KanalKaydi = KanalAyari['urunler'][string];

/** Kanal fiyat gönderimini kabul ettikten sonra ilan listesi birkaç dakika eski fiyatı döndürebilir. */
export const ONAY_KORUMA_MS = 20 * 60_000;
/** Gönderim öncesi fiyatın gecikmeli okuma sayıldığı en uzun süre */
const ESKI_FIYAT_MS = 2 * 3600_000;
/** Kanalda değişen stok en az bu kadar süre sonra ikinci kez aynı okunursa siteye alınır. */
export const DIS_STOK_ONAY_MS = 4 * 60_000;
/** Stok gönderiminden sonra kanalın eski adedi döndürebileceği süre */
const STOK_GECIKME_MS = 10 * 60_000;

const yakin = (a: number | undefined, b: number | undefined) => a !== undefined && b !== undefined && Math.abs(a - b) < 0.005;
const zaman = (t?: string) => { const n = Date.parse(t ?? ''); return Number.isFinite(n) ? n : undefined; };

export type FiyatOkumasi = {
  /** Okunan fiyat "kanalda şu an" olarak yazılmalı mı (gecikmeli eski okuma yazılmaz) */
  yaz: boolean;
  /** Fiyat kanal panelinden değiştirilmiş görünüyor */
  dis?: { eski: number; yeni: number };
};

/** Kanaldan okunan satış fiyatını yorumlar; kaydı DEĞİŞTİRMEZ. */
export function kanalFiyatOkumasi(e: KanalKaydi, fiyat: number | undefined, tarih: string): FiyatOkumasi {
  if (fiyat === undefined || !(fiyat > 0)) return { yaz: false };
  const simdi = zaman(tarih) ?? Date.now();
  const onay = zaman(e.fiyatOnay);
  // Gönderdiğimiz fiyat onaylandı ama ilan listesi hâlâ gönderim öncesi fiyatı döndürüyor: eski okuma, yazılmaz.
  // Gönderim öncesi fiyat biliniyorsa yalnız o değer (2 saate kadar) eski sayılır; üçüncü bir fiyat kanal tarafı değişikliktir.
  if (e.fiyat !== undefined && !yakin(fiyat, e.fiyat) && onay !== undefined) {
    const eski = e.fiyatOnceki === undefined ? simdi - onay < ONAY_KORUMA_MS : yakin(fiyat, e.fiyatOnceki) && simdi - onay < ESKI_FIYAT_MS;
    if (eski) return { yaz: false };
  }
  // Gönderim sonucu beklenirken kanal tarafı değişikliği aranmaz (hangi fiyatın geçerli olacağı belli değil).
  if (e.fiyatIstek) return { yaz: true };
  const onceki = e.kanalFiyat !== undefined && e.kanalFiyat > 0 ? e.kanalFiyat : undefined;
  if (onceki === undefined || yakin(fiyat, onceki) || yakin(fiyat, e.fiyat)) return { yaz: true };
  return { yaz: true, dis: { eski: onceki, yeni: Math.round(fiyat * 100) / 100 } };
}

/** Kanalda değiştirilen fiyatı ürünün o kanala özel fiyatı yapar (panelde Trendyol fiyatı olarak görünür, geri ezilmez). */
export function disFiyatiUygula(a: Pick<KanalAyari, 'urunler' | 'ilanlar'>, urunId: string, yeni: number, tarih: string): void {
  const e = a.urunler[urunId];
  if (!e) return;
  e.ozelFiyat = yeni;
  e.fiyat = yeni;
  e.fiyatTarih = tarih;
  e.fiyatHata = undefined;
  e.fiyatOnay = undefined;
  e.fiyatOnceki = undefined;
  e.kanalFiyat = yeni;
  e.kanalFiyatTarih = tarih;
  const ilan = a.ilanlar[urunId];
  if (ilan) ilan.fiyat = yeni;
}

export type DisStokKarari = {
  urunId: string;
  kod: string;
  /** aday: ilk kez görüldü · bekle: doğrulanıyor/onay bekliyor · al: siteye alınacak · temizle: adetler eşitlendi · yoksay: sitedeki stok kanala yazılır */
  tur: 'aday' | 'bekle' | 'al' | 'temizle' | 'yoksay';
  /** Kanalda okunan adet */
  kanalda: number;
  /** Ortak stoktan hesaplanan kanal hedefi */
  hedef: number;
};

/**
 * Bu eşitlemede kanal stoğu elle değiştirilmiş görünen ilanlar için karar listesi (saf fonksiyon).
 * "aday" ve "bekle" ilanlarına bu turda stok gönderilmez; "al" ilanlarının adedi sitedeki stoğa alınır.
 */
export function disStokPlani(
  a: Pick<KanalAyari, 'urunler'>,
  hedefler: readonly { urunId: string; kod: string; stok: number }[],
  ilanlar: ReadonlyMap<string, { stok: number }>,
  simdi = Date.now(),
): DisStokKarari[] {
  const kararlar: DisStokKarari[] = [];
  for (const k of hedefler) {
    const e = a.urunler[k.urunId];
    const ilan = ilanlar.get(k.kod);
    if (!e || !ilan || e.kod !== k.kod || e.satista === false) continue;
    const kanalda = ilan.stok;
    const aday = e.disStok;
    const temel = { urunId: k.urunId, kod: k.kod, kanalda, hedef: k.stok };
    if (kanalda === k.stok) {
      if (aday) kararlar.push({ ...temel, tur: 'temizle' });
      continue;
    }
    if (aday && aday.stok === kanalda) {
      const t = zaman(aday.tarih);
      kararlar.push({ ...temel, tur: t !== undefined && simdi - t >= DIS_STOK_ONAY_MS ? 'al' : 'bekle' });
      continue;
    }
    // Az önce gönderdiğimiz adet henüz yansımadıysa kanal gönderim öncesi adedi döndürür: bu kanal tarafı değişiklik değildir.
    const gonderim = zaman(e.stokGonderimTarih);
    if (gonderim !== undefined && simdi - gonderim < STOK_GECIKME_MS && e.stokOnceki === kanalda) {
      if (aday) kararlar.push({ ...temel, tur: 'temizle' });
      continue;
    }
    const degisti = e.bildirilen !== undefined && kanalda !== e.bildirilen;
    if (degisti || aday) kararlar.push({ ...temel, tur: 'aday' });
  }
  return kararlar;
}

/**
 * Kanal stok farkı politikası (QA02 EK-02). Kanaldaki düşüş her zaman fiziksel satış değildir (kampanya rezervasyonu, geçici kısıt):
 *  otomatik → plan aynen · onayli → "al" ancak yönetici onaylarsa, yoksa bekler · kapali → fark siteye alınmaz, aday kalmaz.
 */
export function disStokPolitikasiUygula(a: Pick<KanalAyari, 'urunler'> & Partial<Pick<KanalAyari, 'disStokPolitikasi'>>, plan: DisStokKarari[]): DisStokKarari[] {
  const politika = a.disStokPolitikasi ?? 'otomatik';
  return plan.flatMap((k): DisStokKarari[] => {
    // Kanal satış limiti (tavan) olan üründe kanaldaki adet fiziksel stok değildir: satıştan sonraki 3 → 2 düşüşü depoyu
    // 20'den 2'ye EZMEMELİ (STAB-01 §3). Bekleme süresi (aday/bekle) aynen korunur — aradaki siparişler aktarılsın diye —,
    // süre dolunca fark depoya alınmaz, sitedeki hedef (en fazla tavan) kanala geri yazılır. Politika bu ürünleri etkilemez.
    if (a.urunler[k.urunId]?.stokTavani) return [k.tur === 'al' ? { ...k, tur: 'yoksay' } : k];
    const karar = a.urunler[k.urunId]?.disStok?.karar;
    if (karar === 'yoksay' && (k.tur === 'al' || k.tur === 'bekle')) return [{ ...k, tur: 'yoksay' }];
    if (politika === 'kapali') return a.urunler[k.urunId]?.disStok ? [{ ...k, tur: 'temizle' }] : [];
    if (politika === 'onayli' && k.tur === 'al' && karar !== 'al') return [{ ...k, tur: 'bekle' }];
    return [k];
  });
}

/**
 * Kanalda okunan adede göre sitedeki yeni toplam stok. Web'de ödemesi beklenen (ayrılmış) adet korunur,
 * güvenlik payı geri eklenir: kanal adedi = toplam − ayrılan − pay.
 */
export function disStokYeniToplam(toplam: number, satilabilir: number, kanalda: number, guvenlikPayi: number): number {
  const ayrilan = Math.max(0, toplam - satilabilir);
  const yeniSatilabilir = kanalda > 0 ? kanalda + guvenlikPayi : Math.min(satilabilir, guvenlikPayi);
  return Math.max(0, Math.min(100_000, ayrilan + yeniSatilabilir));
}
