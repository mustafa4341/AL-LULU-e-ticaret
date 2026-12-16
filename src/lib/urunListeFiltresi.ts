import type { Urun } from './sema';
import { rutinStokUyarisiVarMi, type EnvanterAyarlari } from './pazaryeri';
import { urunGtin } from './urunKimlik';

export const fiyatGirilmedi = (u: Urun) => u.fiyat <= 1;

/** Liste ve tüm eşleşmeleri dışa aktarma aynı kapsamı kullanır. */
export function urunListeFiltresi(p: URLSearchParams, envanter: EnvanterAyarlari) {
  const aranan = p.get('q')?.toLocaleLowerCase('tr').trim();
  const kategori = p.get('kategori');
  const filtre = p.get('filtre') || 'tumu';
  return (u: Urun) => {
    if (kategori && !u.kategoriler.includes(kategori)) return false;
    const gtin = urunGtin(u);
    if (aranan && ![u.ad, u.kisaAd, u.sku, u.marka, gtin ?? ''].some(x => x.toLocaleLowerCase('tr').includes(aranan))) return false;
    switch (filtre) {
      case 'tumu': return true;
      case 'kritik': return rutinStokUyarisiVarMi(u, envanter);
      case 'azalan': return u.stok > 0 && rutinStokUyarisiVarMi(u, envanter);
      case 'tukenen': return u.stok === 0 && rutinStokUyarisiVarMi(u, envanter);
      case 'barkod': return u.durum === 'yayinda' && !gtin;
      case 'fotosuz': return !u.gorseller.length;
      case 'fiyatsiz': return fiyatGirilmedi(u);
      default: return u.durum === filtre;
    }
  };
}