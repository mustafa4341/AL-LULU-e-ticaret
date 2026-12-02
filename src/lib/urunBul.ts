/**
 * Kanaldan gelen kayıtların (ilan, sipariş kalemi, iade, soru) sitedeki ürününü bulur; panelde fotoğraf göstermek içindir.
 * Yalnız kesin eşleşme kullanılır: ürün kimliği, kanal ilan kodu, SKU, barkod veya birebir aynı ad. Tahmin yapılmaz.
 */
import { KANAL_LISTESI, ilanKodlari, kodNormal, type EnvanterAyarlari } from './pazaryeri';
import type { Urun } from './sema';
import { urunGtin } from './urunKimlik';

export interface UrunIzi { urunId?: string; kodlar?: (string | undefined)[]; ad?: string }

const adNormal = (s: string) => s.toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim();

export function urunBulucu(urunler: Urun[], ayar?: EnvanterAyarlari): (iz: UrunIzi) => Urun | undefined {
  const kimlik = new Map(urunler.map((u) => [u.id, u]));
  const kod = new Map<string, Urun>();
  const ad = new Map<string, Urun>();
  const yaz = (k: string | undefined, u: Urun) => { const n = k ? kodNormal(k) : ''; if (n && !kod.has(n)) kod.set(n, u); };
  for (const u of urunler) {
    for (const k of KANAL_LISTESI) { const e = ayar?.kanallar[k].urunler[u.id]; if (e) for (const x of ilanKodlari(e)) yaz(x, u); }
    yaz(u.sku, u);
    yaz(urunGtin(u), u);
    for (const x of [u.ad, u.kisaAd, `${u.marka} ${u.ad}`, `${u.marka} ${u.kisaAd}`]) if (!ad.has(adNormal(x))) ad.set(adNormal(x), u);
  }
  return (iz) => (iz.urunId ? kimlik.get(iz.urunId) : undefined)
    ?? (iz.kodlar ?? []).map((k) => k ? kod.get(kodNormal(k)) : undefined).find(Boolean)
    ?? (iz.ad ? ad.get(adNormal(iz.ad)) : undefined);
}
