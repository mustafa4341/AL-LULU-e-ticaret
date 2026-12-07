/**
 * Stokta bağlı sermaye ve hareketsiz stok (STAB-01 Paket 9, 08.12.2026).
 *
 * Yalnız olguları toplar: depodaki adet × ürünün güncel alış maliyeti (KDV hariç) ve son N günde satılan adet.
 * Talep tahmini ya da "şu kadar sipariş verin" önerisi ÜRETMEZ (veri < 30 gün; Antigravity STAB-01 §4.2 kuralı).
 * Maliyeti girilmemiş ürün sermayeye 0 diye katılmaz, ayrıca listelenir. Taslak ürünler (örnek/deneme kartları) sayılmaz.
 */
import { maliyetBul, type Finans } from './finans';
import type { DefterSatiri } from './satisDefteri';
import type { Magaza } from './sema';

export type SermayeUrunu = {
  id: string; ad: string; stok: number;
  /** Birim alış maliyeti, KDV hariç kuruş (yoksa eksik) */
  birimMaliyet?: number;
  /** stok × birim maliyet, KDV hariç kuruş */
  sermaye?: number;
  /** Son `gun` günde satılan adet (iadeler düşülmeden; satış hızı göstergesi) */
  satilan: number;
};

export type SermayeOzeti = {
  gun: number;
  /** Stokta bağlı toplam sermaye (KDV hariç kuruş); yalnız maliyeti bilinen ürünler */
  bagli: number;
  stokAdedi: number;
  urunler: SermayeUrunu[];
  /** Stokta olup son `gun` günde hiç satılmayan ürünler, sermayesi büyükten küçüğe */
  hareketsiz: SermayeUrunu[];
  hareketsizSermaye: number;
  /** Stokta olup maliyeti girilmemiş ürünler: sermayeye katılamadı */
  maliyetsiz: SermayeUrunu[];
};

/** Ürünün bugünkü birim maliyeti: kayıtlı maliyet, yoksa maliyet tarihçesindeki bugüne kadarki son kayıt */
export function guncelBirimMaliyet(f: Pick<Finans, 'hbUrunler' | 'maliyetGecmisi'>, urunId: string, simdi: number): number | undefined {
  return f.hbUrunler[urunId]?.maliyet ?? maliyetBul(f, urunId, simdi).maliyet;
}

export function stokSermayesi(
  urunler: Magaza['urunler'], f: Pick<Finans, 'hbUrunler' | 'maliyetGecmisi'>, defter: readonly DefterSatiri[],
  bugun: string, gun = 30, simdi = Date.now(),
): SermayeOzeti {
  const bas = new Date(Date.parse(bugun + 'T00:00:00Z') - (gun - 1) * 86_400_000).toISOString().slice(0, 10);
  const satilan = new Map<string, number>();
  for (const r of defter) {
    if (r.tur !== 'satis' || !r.urunId || r.gun < bas || r.gun > bugun) continue;
    satilan.set(r.urunId, (satilan.get(r.urunId) ?? 0) + r.adet);
  }
  const liste: SermayeUrunu[] = urunler
    .filter((u) => u.durum !== 'taslak' && u.stok > 0)
    .map((u) => {
      const birimMaliyet = guncelBirimMaliyet(f, u.id, simdi);
      return {
        id: u.id, ad: `${u.marka} ${u.kisaAd}`.trim(), stok: u.stok, birimMaliyet,
        sermaye: birimMaliyet === undefined ? undefined : birimMaliyet * u.stok, satilan: satilan.get(u.id) ?? 0,
      };
    })
    .sort((a, b) => (b.sermaye ?? -1) - (a.sermaye ?? -1));
  const hareketsiz = liste.filter((x) => x.satilan === 0 && x.sermaye !== undefined);
  return {
    gun,
    bagli: liste.reduce((t, x) => t + (x.sermaye ?? 0), 0),
    stokAdedi: liste.reduce((t, x) => t + x.stok, 0),
    urunler: liste,
    hareketsiz,
    hareketsizSermaye: hareketsiz.reduce((t, x) => t + x.sermaye!, 0),
    maliyetsiz: liste.filter((x) => x.birimMaliyet === undefined),
  };
}
