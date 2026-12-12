import type { Finans } from './finans';

/** Yalnız gösterim içindir. Kâr ve stok değerlemesinde net maliyet kullanılır. */
export function kdvliAlis(net: number | undefined, oran: number | undefined) {
  if (net === undefined || oran === undefined) return undefined;
  return Math.round(net * (100 + oran) / 100);
}

/** Maliyet kaydına bağlı onaylı faturanın ürün satırlarını kullan.
 * Stok ortalaması ile son faturanın birim tutarı farklı olabilir.
 * Geçmiş bir satışa bugünkü ürün oranı uygulanmaz. */
export function alisGosterimi(f: Pick<Finans, 'hbUrunler' | 'maliyetGecmisi' | 'alisFaturalari'>,
  id: string, satis?: { an: number; net: number }) {
  const kart = f.hbUrunler[id];
  const net = satis?.net ?? kart?.maliyet;
  let son: Finans['maliyetGecmisi'][string][number] | undefined;
  let etkin = -Infinity;
  for (const kayit of f.maliyetGecmisi[id] ?? []) {
    const an = Date.parse(kayit.an);
    if (an >= etkin && an <= (satis?.an ?? Date.now())) {
      son = kayit;
      etkin = an;
    }
  }
  const belge = son?.kaynak === 'alis' && son.belgeId && (satis || son.maliyet === net)
    ? f.alisFaturalari.find(x => x.id === son.belgeId && x.durum === 'onayli' && x.maliyeteIslendi)
    : undefined;
  const oranlar = new Set(belge?.kalemler.filter(k => k.urunId === id).map(k => k.kdvOrani));
  const oran = oranlar.size === 1 ? [...oranlar][0] : satis || oranlar.size > 1 ? undefined : kart?.kdv;
  const kaynak = oranlar.size === 1 ? 'Alış faturası' : 'Ürün kartı';
  const aciklama = oran === undefined ? 'Alış KDV oranı belirsiz' : kaynak + ' · %' + oran + ' KDV ile hesaplandı';
  return { net, dahil: kdvliAlis(net, oran), oran, aciklama, tahmini: oranlar.size !== 1 };
}
