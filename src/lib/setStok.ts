/**
 * Sanal set stok ve darboğaz analizi (Paket B · PB-06).
 * Fiziksel stok, siparişlere ayrılan stok, güvenlik (kritik) eşiği ve satılabilir stok ayrımını koruyarak
 * bir setin oluşturulabilecek adedini hangi bileşenin sınırladığını saf olarak hesaplar.
 * Mevcut set satılabilirlik formülünü DEĞİŞTİRMEZ (`Math.floor(Math.max(0, stok - ayrilan) / adet)`).
 */
import { kritikEsik, type EnvanterAyarlari } from './pazaryeri';
import type { Urun, UrunSeti } from './sema';

export type SetBilesenDurumu = {
  urunId: string;
  ad: string;
  kisaAd: string;
  gorsel?: string;
  gerekliAdet: number;
  yayindaMi: boolean;
  durum: Urun['durum'] | 'silinmis';
  fizikselStok: number;
  ayrilanStok: number;
  guvenlikStogu: number;
  satilabilirStok: number;
  /** Bu bileşenin tek başına izin verdiği en fazla set adedi */
  setKapasitesi: number;
  /** Satılabilir stok güvenlik eşiğinin altında veya eşit mi */
  guvenlikRiskinde: boolean;
  /** Setin satılabilir adedini belirleyen sınırlayıcı bileşen mi */
  darbogazMi: boolean;
  /** Aynı bileşeni paylaşan yayındaki diğer set adları */
  ortakSetler: string[];
};

export type SetDarbogazOzeti = {
  satilabilirSet: number;
  bilesenler: SetBilesenDurumu[];
  darbogazlar: SetBilesenDurumu[];
  ortakSetler: string[];
  guvenlikUyarisi: boolean;
};

export function setDarbogazAnalizi(
  setKaydi: Pick<UrunSeti, 'id' | 'kalemler'>,
  urunHaritasi: Map<string, Urun>,
  ayrilan: Map<string, number>,
  envanter: Pick<EnvanterAyarlari, 'kritikVarsayilan' | 'urunKritik'>,
  tumSetler: readonly Pick<UrunSeti, 'id' | 'ad' | 'durum' | 'kalemler'>[] = [],
): SetDarbogazOzeti {
  if (!setKaydi.kalemler.length) {
    return { satilabilirSet: 0, bilesenler: [], darbogazlar: [], ortakSetler: [], guvenlikUyarisi: false };
  }

  const bilesenler: SetBilesenDurumu[] = setKaydi.kalemler.map((kalem) => {
    const u = urunHaritasi.get(kalem.urunId);
    const ortakSetler = tumSetler
      .filter((x) => x.durum === 'yayinda' && x.id !== setKaydi.id && x.kalemler.some((k) => k.urunId === kalem.urunId))
      .map((x) => x.ad);

    if (!u) {
      return {
        urunId: kalem.urunId,
        ad: kalem.urunId,
        kisaAd: kalem.urunId,
        gerekliAdet: kalem.adet,
        yayindaMi: false,
        durum: 'silinmis',
        fizikselStok: 0,
        ayrilanStok: 0,
        guvenlikStogu: envanter.kritikVarsayilan,
        satilabilirStok: 0,
        setKapasitesi: 0,
        guvenlikRiskinde: true,
        darbogazMi: false,
        ortakSetler,
      };
    }

    const fizikselStok = u.stok;
    const ayrilanStok = ayrilan.get(u.id) ?? 0;
    const satilabilirStok = Math.max(0, fizikselStok - ayrilanStok);
    const guvenlikStogu = kritikEsik(envanter as unknown as EnvanterAyarlari, u.id);
    const yayindaMi = u.durum === 'yayinda';
    const setKapasitesi = yayindaMi && kalem.adet > 0 ? Math.floor(satilabilirStok / kalem.adet) : 0;

    return {
      urunId: u.id,
      ad: `${u.marka} ${u.kisaAd}`.trim(),
      kisaAd: u.kisaAd,
      gorsel: u.gorseller[0]?.src,
      gerekliAdet: kalem.adet,
      yayindaMi,
      durum: u.durum,
      fizikselStok,
      ayrilanStok,
      guvenlikStogu,
      satilabilirStok,
      setKapasitesi,
      guvenlikRiskinde: satilabilirStok <= guvenlikStogu,
      darbogazMi: false,
      ortakSetler,
    };
  });

  const satilabilirSet = Math.max(0, Math.min(...bilesenler.map((b) => b.setKapasitesi)));
  for (const b of bilesenler) {
    b.darbogazMi = b.setKapasitesi === satilabilirSet;
  }

  const darbogazlar = bilesenler.filter((b) => b.darbogazMi);
  const ortakSetler = [...new Set(bilesenler.flatMap((b) => b.ortakSetler))];
  const guvenlikUyarisi = bilesenler.some((b) => b.guvenlikRiskinde);

  return { satilabilirSet, bilesenler, darbogazlar, ortakSetler, guvenlikUyarisi };
}
