import { KANAL_LISTESI } from './pazaryeri';
import type { KanalPanelVerisi } from './kanalPanel';

/** Bir ana ürün ve kanal için en fazla bir satır. Dış değişiklik kararı, son gönderimin önüne geçer. */
export function stokKarsilastirma(v: KanalPanelVerisi) {
  if (!v.depoHazir) return [];
  return KANAL_LISTESI.flatMap(kanal => {
    const d = v.durum(kanal);
    const dis = new Set(d.disStok.map(([id]) => id));
    return [
      ...d.disStok.map(([id, e]) => ({ kanal, id, kanalda: e.disStok!.stok, olmasi: v.hedefStok(kanal, id), karar: e.disStok!.karar, tur: 'dis' as const })),
      ...d.stokFarkli.filter(u => !dis.has(u.id)).map(u => ({ kanal, id: u.id, kanalda: d.k.urunler[u.id]!.bildirilen!, olmasi: v.hedefStok(kanal, u.id), karar: undefined, tur: 'gonderim' as const })),
    ];
  }).sort((a,b) => Number(fazlaStok(b)) - Number(fazlaStok(a)));
}

export const fazlaStok = (s: { kanalda: number; olmasi?: number }) => s.olmasi !== undefined && s.kanalda > s.olmasi;
export type StokFarki = ReturnType<typeof stokKarsilastirma>[number];
export function stokKarari(s: StokFarki, v: KanalPanelVerisi) {
  if (s.olmasi === undefined) return 'Hedef doğrulanamadı';
  if (s.tur === 'gonderim') return 'Hedefle farklı';
  if (s.karar === 'al') return 'Siteye alınacak';
  if (s.karar === 'yoksay') return 'Sitedeki geçerli';
  const politika = v.ayar.kanallar[s.kanal].disStokPolitikasi;
  return politika === 'onayli' ? 'Kararınız bekleniyor' : politika === 'kapali' ? 'Sitedeki geçerli' : 'Otomatik kontrol';
}
