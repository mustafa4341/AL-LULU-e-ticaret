/**
 * Finans ekranlarının ortak verisi: aynı okumalar, aynı hata cümleleri, aynı dönem hesabı.
 * Kâr her zaman satış defterinden gelir (satisDefteri + faaliyetOzeti); ekranlar kendi formülünü yazmaz.
 */
import { magazaOku, siparisleriOku } from './depo';
import { finansGunu, type Finans, type Gider } from './finans';
import { finansOku } from './finansDepo';
import { tyBilinenDefterden, tySiparisDisiKesinti } from './onMuhasebe';
import { envanterAyarlariOku, pazaryeriSiparisleriOku } from './pazaryeriDepo';
import { FAALIYET_GIDERLERI, faaliyetOzeti, satisDefteri, type DefterKanali, type DefterSatiri } from './satisDefteri';

export type KarDokumuVerisi = ReturnType<typeof faaliyetOzeti> & {
  /** Müşterinin ödediği (KDV dahil) kanal kırılımı */
  kanallar: Partial<Record<DefterKanali, number>>;
  /** Kâr düşen giderlerin kategori kırılımı (KDV hariç) */
  giderKategori: [Gider['kategori'], number][];
};

export async function finansPanelVerisi(hatalar: string[]) {
  const [finans, magaza, web, py, envanter] = await Promise.all([
    finansOku(), magazaOku(), siparisleriOku(),
    pazaryeriSiparisleriOku().catch(() => { hatalar.push('Pazaryeri siparişleri okunamadı. Trendyol/Hepsiburada tutarları eksiktir; sayfayı yenileyin.'); return []; }),
    envanterAyarlariOku().catch(() => { hatalar.push('Kanal ayarları okunamadı. Komisyon tahminleri eksik olabilir.'); return undefined; }),
  ]);
  const bugun = finansGunu();
  return { finans, magaza, web, py, envanter, bugun };
}
export type FinansPanelVerisi = Awaited<ReturnType<typeof finansPanelVerisi>>;

export const panelDefteri = (v: FinansPanelVerisi, son = v.bugun): DefterSatiri[] =>
  satisDefteri({ webSiparisleri: v.web, pazaryeriSiparisleri: v.py, magaza: v.magaza, finans: v.finans, envanter: v.envanter, son });

/** Dönem kârı ve kırılımı (Finans özeti, Muhasebe raporları) — İş Merkezi, Satış ve kârlılık ve Excel ile aynı hesap */
export function donemKari(finans: Pick<Finans, 'giderler' | 'trendyol' | 'tyKargoFaturalari'>, satirlar: DefterSatiri[], b: string, s: string): KarDokumuVerisi {
  const icinde = satirlar.filter((x) => x.gun >= b && x.gun <= s);
  const kanallar: KarDokumuVerisi['kanallar'] = {};
  for (const x of icinde) kanallar[x.kanal] = (kanallar[x.kanal] ?? 0) + x.musteriOdedigi;
  const giderKategori = FAALIYET_GIDERLERI
    .map((k): [Gider['kategori'], number] => [k, finans.giderler.filter((g) => g.kategori === k && g.tarih >= b && g.tarih <= s).reduce((t, g) => t + g.tutar - (g.kdv ?? 0), 0)])
    .filter(([, n]) => n !== 0);
  return { ...faaliyetOzeti(icinde, finans.giderler, b, s, tySiparisDisiKesinti(finans, b, s, tyBilinenDefterden(satirlar))), kanallar, giderKategori };
}

/** ?ay=2026-11 seçimi: gelecek ay ve geçersiz değer bu aya düşer */
export function aySecimi(q: URLSearchParams, bugun = finansGunu()) {
  const ham = q.get('ay') ?? '';
  const buAy = bugun.slice(0, 7);
  const ay = /^\d{4}-(0[1-9]|1[0-2])$/.test(ham) && ham <= buAy ? ham : buAy;
  const sonGun = new Date(Date.UTC(+ay.slice(0, 4), +ay.slice(5, 7), 0)).toISOString().slice(0, 10);
  const kaydir = (n: number) => new Date(Date.UTC(+ay.slice(0, 4), +ay.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
  const ad = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(ay + '-01T00:00:00Z'));
  return { ay, ad, bas: ay + '-01', son: ay === buAy ? bugun : sonGun, buAyMi: ay === buAy, onceki: kaydir(-1), sonraki: ay < buAy ? kaydir(1) : undefined };
}

export const isaretliPara = (n: number, yaz: (k: number) => string) => (n < 0 ? '−' : '') + yaz(Math.abs(n));
