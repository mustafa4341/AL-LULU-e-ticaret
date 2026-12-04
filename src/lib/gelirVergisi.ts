/**
 * Şahıs işletmesi için TAHMİNÎ yıllık gelir vergisi (ücret dışı gelirler tarifesi). Sabit oran (kurumlar vergisi) uygulanmaz.
 * Dilimler yıla göre tanımlıdır; tarifesi yazılmamış yıl için tahmin yapılmaz (undefined). Bağ-Kur, bağış, zarar mahsubu,
 * geçici vergi gibi kalemler burada yoktur: kesin tutar beyannamede muhasebeciyle belirlenir. Tutarlar kuruş.
 */
import type { Finans } from './finans';
import { faaliyetOzeti, type DefterSatiri } from './satisDefteri';
import { tyBilinenDefterden, tySiparisDisiKesinti } from './onMuhasebe';

type Dilim = { ustSinir: number; oranBp: number };
/** 2026: Gelir Vergisi Genel Tebliği Seri No 332, Resmî Gazete 31.12.2025 (5. mükerrer) — ücret dışı gelirler */
const TARIFE: Record<string, { kaynak: string; dilimler: Dilim[] }> = {
  2026: {
    kaynak: 'GVK Genel Tebliği 332 (RG 31.12.2025)',
    dilimler: [
      { ustSinir: 190_000_00, oranBp: 1500 },
      { ustSinir: 400_000_00, oranBp: 2000 },
      { ustSinir: 1_000_000_00, oranBp: 2700 },
      { ustSinir: 5_300_000_00, oranBp: 3500 },
      { ustSinir: Number.POSITIVE_INFINITY, oranBp: 4000 },
    ],
  },
};
export const gelirVergisiTarifesi = (yil: string) => TARIFE[yil];

/** Yıllık kazanca (matrah, kuruş) artan oranlı tarife. Zararda vergi 0. */
export function gelirVergisi(yil: string, matrah: number): number | undefined {
  const t = TARIFE[yil];
  if (!t) return undefined;
  let vergi = 0;
  let alt = 0;
  for (const d of t.dilimler) {
    if (matrah <= alt) break;
    vergi += (Math.min(matrah, d.ustSinir) - alt) * d.oranBp / 10_000;
    alt = d.ustSinir;
  }
  return Math.round(vergi);
}

export type GelirVergisiTahmini = {
  yil: string; kaynak?: string;
  /** Yıl başından `son` gününe kadar KDV hariç faaliyet kârı */
  kazanc: number;
  /** Tarifeye göre hesaplanan vergi (yıl başından); tarife yoksa undefined */
  vergi?: number;
  /** Pazaryerlerinin kestiği, mahsup edilecek stopaj (gerçekleşen kesinti) */
  stopaj: number;
  /** Stopaj mahsubundan sonra kalan tahmini vergi */
  kalan?: number;
  /** Yalnız `bas`–`son` dönemine düşen vergi (dönem sonu kümülatif − dönem öncesi kümülatif) */
  donemVergisi?: number;
  eksikSatir: number;
};

/** Yıl içi kümülatif tahmin; dönem vergisi artan oranlar yüzünden ay ay farklı çıkar. */
export function gelirVergisiTahmini(f: Pick<Finans, 'giderler' | 'trendyol' | 'tyKargoFaturalari'>, defter: DefterSatiri[], bas: string, son: string): GelirVergisiTahmini {
  const yil = son.slice(0, 4);
  const yilBasi = yil + '-01-01';
  const bilinen = tyBilinenDefterden(defter);
  const ozet = (b: string, s: string) => faaliyetOzeti(defter.filter((r) => r.gun >= b && r.gun <= s), f.giderler, b, s, tySiparisDisiKesinti(f, b, s, bilinen));
  const yilOzeti = ozet(yilBasi, son);
  const onceGun = new Date(Date.parse((bas > yilBasi ? bas : yilBasi) + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10);
  const onceKazanc = onceGun < yilBasi ? 0 : ozet(yilBasi, onceGun).faaliyetKari;
  const vergi = gelirVergisi(yil, yilOzeti.faaliyetKari);
  const onceVergi = gelirVergisi(yil, onceKazanc);
  return {
    yil, kaynak: TARIFE[yil]?.kaynak, kazanc: yilOzeti.faaliyetKari, stopaj: yilOzeti.stopaj, eksikSatir: yilOzeti.eksikSatir,
    ...(vergi === undefined ? {} : { vergi, kalan: Math.max(0, vergi - Math.max(0, yilOzeti.stopaj)), donemVergisi: vergi - (onceVergi ?? 0) }),
  };
}
