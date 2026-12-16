/**
 * Kargo KDV Ortak Hesaplama Servisi — TASLAK / PROTOTİP (Paket E · PE-03 · F21).
 *
 * UYARI: Bu modül canlı fiyatlandırma, satış defteri veya fatura motoruna BAĞLI DEĞİLDİR.
 * Muhasebeci ve güncel mevzuat (KDVK m. 24/c ve ikincil düzenlemeler) doğrulaması olmadan
 * mevcut finansal formüller DEĞİŞTİRİLMEZ.
 *
 * Mevcut 3 kod noktasındaki fark (15.12.2026 doğrulandı):
 *  1. src/lib/hepsiburadaTarife.ts:157 → müşteri kargosunu ürünün KDV oranıyla ayırır (örn. %10 → 149 TL = 135,45 TL net)
 *  2. src/lib/siparisMerkezi.ts:622    → müşteri kargosunu sabit %20 ile ayırır (149 TL = 124,17 TL net)
 *  3. src/lib/faturaMerkezi.ts:135     → fatura kargo satırını sabit %20 ile keser (149 TL = 124,17 TL net)
 *  → %10 KDV'li üründe 149 TL kargo örneğinde net fark: 11,28 TL (1.128 kuruş).
 */

export type KargoKdvKurali = 'sabit-20' | 'urun-orani' | 'karma-oransal';

export type KargoKdvSonucu = {
  kural: KargoKdvKurali;
  brutKurus: number;
  netKurus: number;
  kdvKurus: number;
  /** Karma sepette birden fazla KDV dilimine bölünmüş satırlar */
  dilimler: { kdvOrani: number; brutKurus: number; netKurus: number; kdvKurus: number }[];
};

const kdvAyir = (brutKurus: number, kdvOrani: number) => {
  const netKurus = Math.round((brutKurus * 100) / (100 + kdvOrani));
  return { kdvOrani, brutKurus, netKurus, kdvKurus: brutKurus - netKurus };
};

/**
 * Muhasebeci kararı sonrası tüm 3 kod noktasının (`hepsiburadaTarife`, `siparisMerkezi`, `faturaMerkezi`)
 * ortak kullanması planlanan saf Kargo KDV ayırıcı (henüz canlıya bağlı değildir).
 */
export function kargoKdvTaslakHesapla(girdi: {
  brutKurus: number;
  kural: KargoKdvKurali;
  urunKdvOrani?: number;
  kalemler?: readonly { tutarKurus: number; kdvOrani: number }[];
}): KargoKdvSonucu {
  const brut = Math.max(0, Math.round(girdi.brutKurus));
  if (brut === 0) {
    return { kural: girdi.kural, brutKurus: 0, netKurus: 0, kdvKurus: 0, dilimler: [] };
  }
  if (girdi.kural === 'sabit-20') {
    const d = kdvAyir(brut, 20);
    return { kural: 'sabit-20', brutKurus: brut, netKurus: d.netKurus, kdvKurus: d.kdvKurus, dilimler: [d] };
  }
  if (girdi.kural === 'urun-orani') {
    const oran = girdi.urunKdvOrani ?? 20;
    const d = kdvAyir(brut, oran);
    return { kural: 'urun-orani', brutKurus: brut, netKurus: d.netKurus, kdvKurus: d.kdvKurus, dilimler: [d] };
  }
  // karma-oransal: kargo brüt tutarı sepetteki KDV gruplarının ağırlığına göre paylaştırılır (kuruş toplamı korunur)
  const kalemler = (girdi.kalemler ?? []).filter((k) => k.tutarKurus > 0);
  const toplamTutar = kalemler.reduce((t, k) => t + k.tutarKurus, 0);
  if (!toplamTutar) {
    const d = kdvAyir(brut, girdi.urunKdvOrani ?? 20);
    return { kural: 'karma-oransal', brutKurus: brut, netKurus: d.netKurus, kdvKurus: d.kdvKurus, dilimler: [d] };
  }
  const gruplar = new Map<number, number>();
  for (const k of kalemler) gruplar.set(k.kdvOrani, (gruplar.get(k.kdvOrani) ?? 0) + k.tutarKurus);
  const sirali = [...gruplar.entries()].sort((a, b) => b[1] - a[1]);
  let kalan = brut;
  const dilimler = sirali.map(([oran, agirlik], i) => {
    const pay = i === sirali.length - 1 ? kalan : Math.round((brut * agirlik) / toplamTutar);
    kalan -= pay;
    return kdvAyir(pay, oran);
  });
  const netKurus = dilimler.reduce((t, d) => t + d.netKurus, 0);
  return { kural: 'karma-oransal', brutKurus: brut, netKurus, kdvKurus: brut - netKurus, dilimler };
}

/** F21 farkını (hepsiburadaTarife ürün KDV'si vs siparisMerkezi/faturaMerkezi sabit %20) kuruş düzeyinde ölçer. */
export function f21FarkOlc(brutKurus: number, urunKdvOrani: number) {
  const urunOranli = kargoKdvTaslakHesapla({ brutKurus, kural: 'urun-orani', urunKdvOrani });
  const sabit20 = kargoKdvTaslakHesapla({ brutKurus, kural: 'sabit-20' });
  return {
    brutKurus,
    urunKdvOrani,
    hepsiburadaTarifeNetKurus: urunOranli.netKurus,
    siparisVeFaturaNetKurus: sabit20.netKurus,
    netFarkKurus: urunOranli.netKurus - sabit20.netKurus,
  };
}
