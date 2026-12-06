/** Ortak fiyat motorunun bağlamını okur (sunucu): finans, kanal ayarları, kanalların son kargo firmaları, web kargo kuralı. */
import { magazaOku } from './depo';
import { finansOku } from './finansDepo';
import type { FiyatBaglami } from './fiyatMotoru';
import { envanterAyarlariOku, sonKargoFirmalari } from './pazaryeriDepo';
import type { Magaza } from './sema';

export async function fiyatBaglamiOku(magaza?: Pick<Magaza, 'site'>): Promise<FiyatBaglami> {
  const [m, finans, ayar, firmalar] = await Promise.all([
    magaza ?? magazaOku(true),
    finansOku(),
    envanterAyarlariOku(),
    sonKargoFirmalari().catch(() => ({})),
  ]);
  return { finans, ayar, firmalar, webKargo: m.site.kargo };
}
