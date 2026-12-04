/**
 * Sitedeki sanal setin pazaryerinde tek ilan olarak satılması (QA02 EK-03). Saf mantık; ağ/veritabanı yok.
 *
 * Platform kuralı: set, satıcı panelinde KENDİ barkodu/stok kodu olan ayrı bir ilandır (parçanın barkodu kullanılamaz, parça ilanına
 * "paket" eklenmez). Panel yalnız var olan onaylı ilanı sete bağlar; ilan, fiyat ve görsel satıcı panelinde yönetilir.
 *
 * Stok: setin kendi stoğu yoktur. Kanala giden adet = parçaların yettiği set sayısı (en kıt parça belirler).
 * Sipariş: set satırı, parçalarına ayrılarak kaydedilir; stok, maliyet, kâr, paketleme ve iade parça bazında yürür. Parça oranı satış
 * anındaki tanımla sabitlenir (set sonradan değişse de eski sipariş değişmez). Kanala geri giden satır her zaman asıl set satırıdır.
 */
import { kodNormal, type EnvanterAyarlari, type GelenKalem, type Kanal, type KanalAyari, type PazaryeriKalem, type PazaryeriSiparisi } from './pazaryeri';
import { paylastir } from './paylastir';
import type { Magaza } from './sema';
import { urunGtin } from './urunKimlik';

/** Set ilanlarının stok eşitlemesindeki kimliği (ürün kimlikleri ":" içermez, karışmaz) */
export const SET_ON = 'set:';
export const setAnahtari = (setId: string) => SET_ON + setId;
type Katalog = Pick<Magaza, 'urunler'> & Partial<Pick<Magaza, 'setler'>>;

/** Parçaların yettiği set adedi (satılabilir stoklarla). Parça katalogda yoksa 0. */
export function setSatilabilir(kalemler: readonly { urunId: string; adet: number }[], stoklar: ReadonlyMap<string, number>): number {
  if (!kalemler.length) return 0;
  return Math.max(0, Math.min(...kalemler.map((k) => Math.floor((stoklar.get(k.urunId) ?? 0) / Math.max(1, k.adet)))));
}

/** Kod bu kanalda bir set ilanına bağlı mı (tekil ürüne bağlanamaz) */
export const setKoduMu = (a: Partial<Pick<KanalAyari, 'setIlanlari'>>, kod: string) =>
  Object.values(a.setIlanlari ?? {}).some((e) => kodNormal(e.kod) === kodNormal(kod));
/** Kanalda bu koda bağlı set kimliği */
export const setIlanBul = (a: Pick<KanalAyari, 'setIlanlari'>, k: Pick<GelenKalem, 'barkod' | 'stokKodu'>): string | undefined => {
  const kodlar = new Set([k.barkod, k.stokKodu].filter(Boolean).map((x) => kodNormal(x)));
  return Object.entries(a.setIlanlari ?? {}).find(([, e]) => kodlar.has(kodNormal(e.kod)))?.[0];
};

/**
 * Gelen satırlardaki set ilanlarını parçalarına ayırır. Daha önce ayrılmış satır KAYITTAKİ oranla ayrılır. Satır kimliği olmayan
 * (Excel) set satırı ayrılmaz: eşleşmemiş görünür. Dönen `kapanan`: parçaya dönüşen eski (stoğu düşmemiş) satır kimlikleri.
 */
export function setKalemleriniAc(
  gelen: readonly GelenKalem[], eski: Pick<PazaryeriSiparisi, 'kalemler'> | undefined, kanal: Kanal, m: Katalog, a: EnvanterAyarlari,
): { kalemler: GelenKalem[]; kapanan: Set<string> } {
  const kapanan = new Set<string>();
  // Ürün haritası yalnız bir set ilanı açılırken gerekir; her siparişte kurmak 10.000 üründe aktarımı O(sipariş × ürün) yapıyordu (QA-04 hız testi)
  let urunHaritasi: Map<string, Katalog['urunler'][number]> | undefined;
  const urunBul = (id: string) => (urunHaritasi ??= new Map(m.urunler.map((u) => [u.id, u]))).get(id);
  const kalemler = gelen.flatMap((k): GelenKalem[] => {
    if (!k.satirId) return [k];
    const kayitli = (eski?.kalemler ?? []).filter((e) => e.set?.satirId === k.satirId);
    let parcalar: { urunId: string; adet: number; agirlik: number; barkod?: string; stokKodu?: string; ad: string }[];
    let set: { id: string; ad: string; kod: string };
    if (kayitli.length) {
      set = { id: kayitli[0]!.set!.id, ad: kayitli[0]!.set!.ad, kod: kayitli[0]!.set!.kod };
      parcalar = kayitli.map((e) => ({
        urunId: e.urunId!, adet: e.set!.parcaAdet, agirlik: e.tutar + (e.kanalIndirimi ?? 0), barkod: e.barkod, stokKodu: e.stokKodu, ad: e.ad,
      }));
    } else {
      const setId = setIlanBul(a.kanallar[kanal], k);
      const tanim = setId ? m.setler?.find((x) => x.id === setId) : undefined;
      if (!setId || !tanim) return [k];
      // Bağlantıdan önce ürüne eşleşmiş ya da stoğu düşmüş satır olduğu gibi kalır (çift düşüm olmaz)
      const acik = (eski?.kalemler ?? []).find((e) => e.satirId === k.satirId);
      if (acik && (acik.urunId || acik.dusulen > 0)) return [k];
      if (acik) kapanan.add(k.satirId);
      set = { id: setId, ad: tanim.ad.slice(0, 200), kod: a.kanallar[kanal].setIlanlari[setId]!.kod };
      const adetler = new Map<string, number>();
      for (const p of tanim.kalemler) adetler.set(p.urunId, (adetler.get(p.urunId) ?? 0) + p.adet);
      parcalar = [...adetler].map(([urunId, adet]) => {
        const u = urunBul(urunId);
        return {
          urunId, adet, agirlik: (u?.fiyat ?? 1) * adet, ad: `${tanim.ad} · ${u ? `${u.marka} ${u.kisaAd}` : urunId}`,
          ...(u && urunGtin(u) ? { barkod: urunGtin(u) } : {}), ...(u?.sku ? { stokKodu: u.sku } : {}),
        };
      });
    }
    const agirlik = parcalar.map((p) => p.agirlik);
    const bol = (n?: number) => n === undefined ? undefined : paylastir(n, agirlik);
    const tutar = bol(k.tutar)!, kanalInd = bol(k.kanalIndirimi), saticiInd = bol(k.saticiIndirimi), komisyon = bol(k.komisyonTutari);
    return parcalar.map((p, i) => ({
      satirId: `${k.satirId}#${p.urunId}`, barkod: p.barkod, stokKodu: p.stokKodu, ad: p.ad.slice(0, 300), adet: k.adet * p.adet, tutar: tutar[i]!,
      ...(kanalInd?.[i] ? { kanalIndirimi: kanalInd[i] } : {}), ...(saticiInd?.[i] ? { saticiIndirimi: saticiInd[i] } : {}),
      ...(k.komisyonBp !== undefined ? { komisyonBp: k.komisyonBp } : {}), ...(komisyon ? { komisyonTutari: komisyon[i] } : {}),
      ...(k.kdvOrani !== undefined ? { kdvOrani: k.kdvOrani } : {}), hamDurum: k.hamDurum,
      setParca: { urunId: p.urunId, set: { ...set, satirId: k.satirId!, adet: k.adet, parcaAdet: p.adet } },
    }));
  });
  return { kalemler, kapanan };
}

/** Kanala geri bildirilecek satırlar: set parçaları asıl set satırında ve set adedinde birleşir. */
export function kanalSatirlari(kalemler: readonly Pick<PazaryeriKalem, 'satirId' | 'adet' | 'ad' | 'set'>[]): { satirId: string; adet: number; ad: string }[] {
  const m = new Map<string, { satirId: string; adet: number; ad: string }>();
  for (const k of kalemler) {
    const satirId = k.set?.satirId ?? k.satirId;
    if (satirId && !m.has(satirId)) m.set(satirId, { satirId, adet: k.set?.adet ?? k.adet, ad: k.set?.ad ?? k.ad });
  }
  return [...m.values()];
}
/** Trendyol paket durumu isteğinin satırları */
export const trendyolSatirlari = (kalemler: Parameters<typeof kanalSatirlari>[0]) =>
  kanalSatirlari(kalemler).filter((k) => /^\d+$/.test(k.satirId)).map((k) => ({ lineId: Number(k.satirId), quantity: k.adet }));

