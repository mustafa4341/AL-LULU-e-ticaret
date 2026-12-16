import { ESKI_MALIYET_BASLANGICI, maliyetBul, type Finans } from './finans';
import type { DefterSatiri } from './satisDefteri';

/**
 * Maliyet geçerlilik düzeltmesinin geçmiş satışlara etkisi (15.12 bölüm 6.7).
 * Kural: maliyeti ZATEN kayıtlı bir satışın kârı sessizce değişmez. Düzeltme kaydedilmeden önce, satış anındaki maliyeti
 * değişecek satırlar bu fonksiyonla bulunur ve kullanıcıdan ayrıca onay alınır. Maliyeti eksik satırların tamamlanması
 * ("Hesaplanamadı" → kâr) bilinçli bir düzeltme olduğundan onay gerektirmez; ayrıca sayılır.
 * Hiçbir hesap formülü değişmez: aynı maliyetBul kuralı, eklenecek kayıtla birlikte yeniden çalıştırılır.
 */
export type MaliyetEtkisi = {
  urunId: string;
  /** Maliyeti kayıtlıyken değişecek satış satırları */
  degisenSatir: number;
  degisenAdet: number;
  /** Bu satırların eski ve yeni toplam maliyeti (KDV hariç kuruş) */
  eskiMaliyet: number;
  yeniMaliyet: number;
  /** Kâr farkı = eski maliyet − yeni maliyet (pozitifse kâr artar) */
  karFarki: number;
  ilkGun?: string;
  sonGun?: string;
  /** Maliyeti eksik olup bu kayıtla tamamlanacak satırlar (onay gerektirmez) */
  tamamlananSatir: number;
};

/** İstanbul günü başlangıcı (00:00, UTC+3) ISO anı — finansDepo.maliyetGecerlilikDuzelt ile aynı */
export const gecerlilikAni = (gun: string) => new Date(Date.parse(gun + 'T00:00:00.000+03:00')).toISOString();

export function maliyetDuzeltmeEtkisi(
  f: Pick<Finans, 'maliyetGecmisi'>,
  defter: DefterSatiri[],
  kayit: { urunId: string; gecerlilik: string; maliyet: number },
): MaliyetEtkisi {
  const an = gecerlilikAni(kayit.gecerlilik);
  const anMs = Date.parse(an);
  const sonra: Pick<Finans, 'maliyetGecmisi'> = {
    maliyetGecmisi: { ...f.maliyetGecmisi, [kayit.urunId]: [...(f.maliyetGecmisi[kayit.urunId] ?? []), { an, maliyet: kayit.maliyet }] },
  };
  const e: MaliyetEtkisi = { urunId: kayit.urunId, degisenSatir: 0, degisenAdet: 0, eskiMaliyet: 0, yeniMaliyet: 0, karFarki: 0, tamamlananSatir: 0 };
  for (const r of defter) {
    if (r.tur !== 'satis' || r.urunId !== kayit.urunId || r.zamanMs < anMs) continue;
    const eski = maliyetBul(f, r.urunId, r.zamanMs).maliyet;
    const yeni = maliyetBul(sonra, r.urunId, r.zamanMs).maliyet;
    if (eski === undefined) { if (yeni !== undefined) e.tamamlananSatir++; continue; }
    if (yeni === undefined || yeni === eski) continue;
    e.degisenSatir++;
    e.degisenAdet += r.adet;
    e.eskiMaliyet += eski * r.adet;
    e.yeniMaliyet += yeni * r.adet;
    if (!e.ilkGun || r.gun < e.ilkGun) e.ilkGun = r.gun;
    if (!e.sonGun || r.gun > e.sonGun) e.sonGun = r.gun;
  }
  e.karFarki = e.eskiMaliyet - e.yeniMaliyet;
  return e;
}

/** Birden çok kayıt: her ürün kendi önceki kayıtlarıyla değerlendirilir (aynı ürün iki kez gelirse sıra korunur) */
export function topluMaliyetEtkisi(
  f: Pick<Finans, 'maliyetGecmisi'>,
  defter: DefterSatiri[],
  kayitlar: { urunId: string; gecerlilik: string; maliyet: number }[],
): MaliyetEtkisi[] {
  let durum: Pick<Finans, 'maliyetGecmisi'> = f;
  const sonuc: MaliyetEtkisi[] = [];
  for (const k of kayitlar) {
    const e = maliyetDuzeltmeEtkisi(durum, defter, k);
    if (e.degisenSatir) sonuc.push(e);
    durum = { maliyetGecmisi: { ...durum.maliyetGecmisi, [k.urunId]: [...(durum.maliyetGecmisi[k.urunId] ?? []), { an: gecerlilikAni(k.gecerlilik), maliyet: k.maliyet }] } };
  }
  return sonuc;
}

/** Ürünün maliyet özeti: son değişiklik, önceki değer ve tarihçe (yeniden eskiye). Eski sürümün belgesiz başlangıç kaydı ayrı işaretlenir. */
export function maliyetOzeti(f: Pick<Finans, 'maliyetGecmisi'>, urunId: string) {
  const ham = f.maliyetGecmisi[urunId] ?? [];
  const kayitAnMs = (x: (typeof ham)[number]) => Date.parse(x.kayitAni ?? x.an);
  const tarihce = ham
    .map((x, sira) => ({ ...x, sira, belgesiz: x.an === ESKI_MALIYET_BASLANGICI }))
    .sort((a, b) => kayitAnMs(b) - kayitAnMs(a) || b.sira - a.sira);
  const sonSira = tarihce.findIndex((x) => !x.belgesiz);
  const son = sonSira < 0 ? undefined : tarihce[sonSira];
  // Geriye dönük düzeltmelerde kayıt sırası, satış anındaki maliyeti kanıtlamaz.
  return { tarihce, son, onceki: son?.oncekiMaliyet ?? undefined };
}
