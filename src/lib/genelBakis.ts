/**
 * İş Merkezi (genel bakış) özet hesapları — saf işlevler (13.12.2026).
 * Yeni bir kâr/satış tanımı KURMAZ: satış tutarı ve sipariş sayısı kanalToplamlari ile aynı kayıtlardan (lib/kanalOzeti.ts),
 * kâr satış defterinden (lib/satisDefteri.ts) gelir. Burada yalnız güne, aya ve ürüne göre toplanır.
 */
import type { Siparis } from './sema';
import type { PazaryeriSiparisi } from './pazaryeri';
import type { DefterSatiri } from './satisDefteri';
import { satisKayitlari } from './kanalOzeti';

export type GunVerisi = { gun: string; satis: number; adet: number; kar: number };

const GUN_MS = 86_400_000;
export const gunEkle = (gun: string, n: number) => new Date(Date.parse(gun + 'T00:00:00Z') + n * GUN_MS).toISOString().slice(0, 10);
const aySonu = (ay: string) => gunEkle(gunEkle(ay + '-01', 32).slice(0, 7) + '-01', -1);

/** Her gün için satış (KDV dahil, kuruş), sipariş sayısı ve net kâr; satışsız gün 0 olarak yer alır. */
export function gunlukSeri(web: Siparis[], pazar: PazaryeriSiparisi[], defter: DefterSatiri[], son: string, gunSayisi: number): GunVerisi[] {
  const bas = gunEkle(son, 1 - gunSayisi);
  const m = new Map<string, GunVerisi>();
  for (let i = 0; i < gunSayisi; i++) { const gun = gunEkle(bas, i); m.set(gun, { gun, satis: 0, adet: 0, kar: 0 }); }
  for (const s of satisKayitlari(web, pazar)) { const g = m.get(s.gun); if (g) { g.satis += s.kurus; g.adet++; } }
  for (const r of defter) { const g = m.get(r.gun); if (g && r.netKar !== undefined) g.kar += r.netKar; }
  return [...m.values()];
}

/** Karşılaştırma dönemi: geçen ayın aynı günleri (ayın 13'ündeysek geçen ayın 1–13'ü) ve geçen ayın tamamı */
export function gecenAy(bugun: string) {
  const ay = gunEkle(bugun.slice(0, 7) + '-01', -1).slice(0, 7);
  const bas = ay + '-01';
  const son = aySonu(ay);
  const ayniGun = ay + bugun.slice(7);
  return { bas, son, ayniGun: ayniGun > son ? son : ayniGun };
}

/** Yüzde değişim; önceki dönem sıfırsa karşılaştırma yapılmaz (uydurma %100 gösterilmez) */
export const degisim = (simdi: number, once: number): number | undefined => (once > 0 ? (simdi - once) / once : undefined);

/** Kâra giden yol: kârı hesaplanabilen satışların KDV hariç geliri nereye gitti (paylar geliri tam böler) */
export function gelirDagilimi(t: { karliGelir: number; karliMaliyet: number; karliKomisyon: number; karliKargo: number; karliHizmet: number; karliPaketleme: number; netKar: number }) {
  if (t.karliGelir <= 0) return undefined;
  const kalemler = [
    { kod: 'urun', ad: 'Ürün maliyeti', tutar: t.karliMaliyet },
    { kod: 'komisyon', ad: 'Komisyon', tutar: t.karliKomisyon },
    { kod: 'kargo', ad: 'Kargo', tutar: t.karliKargo },
    { kod: 'diger', ad: 'Hizmet ve paketleme', tutar: t.karliHizmet + t.karliPaketleme },
    { kod: 'kar', ad: 'Ürün kârı', tutar: t.netKar },
  ];
  return { gelir: t.karliGelir, kalemler: kalemler.map((k) => ({ ...k, pay: k.tutar / t.karliGelir })) };
}

/* ───────────── Grafik geometrisi (sunucu ve tarayıcı aynı işlevi kullanır) ───────────── */

/** 1-2-5 adımlı yuvarlak eksen üst sınırı ve aralığı */
export function eksen(enBuyuk: number, bolme = 4): { ust: number; adim: number } {
  if (!(enBuyuk > 0)) return { ust: bolme, adim: 1 };
  const ham = enBuyuk / bolme;
  const us = 10 ** Math.floor(Math.log10(ham));
  const adim = [1, 2, 2.5, 5, 10].map((x) => x * us).find((x) => x >= ham)!;
  return { ust: adim * bolme, adim };
}

/** Tekdüze (monotone) eğri: noktalardan geçer, aralarda olmayan tepe/çukur üretmez (Fritsch–Carlson) */
export function egri(n: readonly (readonly [number, number])[]): string {
  if (!n.length) return '';
  if (n.length === 1) return `M${n[0]![0]},${n[0]![1]}`;
  const f = (x: number) => Math.round(x * 100) / 100;
  const dx: number[] = []; const e: number[] = [];
  for (let i = 0; i < n.length - 1; i++) { dx.push(n[i + 1]![0] - n[i]![0]); e.push((n[i + 1]![1] - n[i]![1]) / (dx[i] || 1)); }
  const t: number[] = [e[0]!];
  for (let i = 1; i < n.length - 1; i++) t.push(e[i - 1]! * e[i]! <= 0 ? 0 : (e[i - 1]! + e[i]!) / 2);
  t.push(e[e.length - 1]!);
  for (let i = 0; i < e.length; i++) {
    if (e[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i]! / e[i]!; const b = t[i + 1]! / e[i]!; const h = Math.hypot(a, b);
    if (h > 3) { t[i] = (3 * a * e[i]!) / h; t[i + 1] = (3 * b * e[i]!) / h; }
  }
  let d = `M${f(n[0]![0])},${f(n[0]![1])}`;
  for (let i = 0; i < n.length - 1; i++) {
    const h = dx[i]! / 3;
    d += `C${f(n[i]![0] + h)},${f(n[i]![1] + t[i]! * h)} ${f(n[i + 1]![0] - h)},${f(n[i + 1]![1] - t[i + 1]! * h)} ${f(n[i + 1]![0])},${f(n[i + 1]![1])}`;
  }
  return d;
}

export const GRAFIK = { en: 760, boy: 270, sol: 52, sag: 12, ust: 12, alt: 28 } as const;

/** Satış + kâr çizgi grafiğinin bütün ölçüleri. Kâr eksiye düşerse eksen sıfırın altına iner. */
export function cizgiGrafik(seri: GunVerisi[]) {
  const { en, boy, sol, sag, ust, alt } = GRAFIK;
  const { ust: tavan, adim } = eksen(Math.max(...seri.map((g) => Math.max(g.satis, g.kar)), 0));
  const enKucuk = Math.min(0, ...seri.map((g) => g.kar));
  const taban = enKucuk < 0 ? -adim * Math.ceil(-enKucuk / adim) : 0;
  const x = (i: number) => sol + (seri.length < 2 ? 0 : (i * (en - sol - sag)) / (seri.length - 1));
  const y = (v: number) => ust + ((tavan - v) / (tavan - taban)) * (boy - ust - alt);
  const satis = seri.map((g, i) => [x(i), y(g.satis)] as const);
  const kar = seri.map((g, i) => [x(i), y(g.kar)] as const);
  const izgara: { y: number; deger: number }[] = [];
  for (let v = taban; v <= tavan + adim / 2; v += adim) izgara.push({ y: y(v), deger: v });
  const araliK = Math.max(1, Math.ceil(seri.length / 8));
  const gunler = seri.map((g, i) => ({ i, x: x(i), gun: g.gun })).filter((g) => (seri.length - 1 - g.i) % araliK === 0);
  const satisYolu = egri(satis);
  return { satis, kar, izgara, gunler, satisYolu, karYolu: egri(kar), alan: seri.length ? `${satisYolu}L${x(seri.length - 1)},${y(0)}L${x(0)},${y(0)}Z` : '', sifir: y(0) };
}

/** Halka dilimi yolu (0..1 arası başlangıç ve bitiş payı, saat 12'den) */
export function halkaDilimi(bas: number, son: number, r = 84, k = 17, m = 100): string {
  const p = (pay: number, yc: number) => { const a = pay * 2 * Math.PI - Math.PI / 2; return `${(m + yc * Math.cos(a)).toFixed(2)},${(m + yc * Math.sin(a)).toFixed(2)}`; };
  const uc = Math.min(son, bas + 0.9999);
  const buyuk = uc - bas > 0.5 ? 1 : 0;
  return `M${p(bas, r)}A${r},${r} 0 ${buyuk} 1 ${p(uc, r)}L${p(uc, r - k)}A${r - k},${r - k} 0 ${buyuk} 0 ${p(bas, r - k)}Z`;
}
