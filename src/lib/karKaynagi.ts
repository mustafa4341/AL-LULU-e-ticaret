/**
 * Kârdan kaynağa iniş (P0, 14.12.2026): ekrandaki bir tutarı oluşturan kayıtlar ve hesaba girmeyenler, nedeniyle.
 * Yeni hesap YOK: satış defteri satırları ve gider fişleri toplanır. Satırların toplamı özetle kuruşu kuruşuna tutar; kesintinin
 * komisyon/kargo/hizmet diye bölünmesinden doğan fark gizlenmez, ayrı (`yuvarlama`) döner ve ekranda yazılır.
 */
import type { Gider } from './finans';
import { FAALIYET_GIDERLERI, type DefterSatiri, type DefterToplami } from './satisDefteri';

export const KAYNAK_TURLERI = {
  satis: ['Satışlar', 'Müşterinin ödediği, KDV dahil. İade ve iptal ters kayıtla düşülür.'],
  gelir: ['KDV hariç satış geliri', 'Pazaryerinin karşıladığı indirimler dahil.'],
  maliyet: ['Satılan ürünlerin alış maliyeti', 'Satış anındaki maliyet, KDV hariç. Yalnız kârı hesaplanan satışlar.'],
  kesinti: ['Komisyon, kargo, hizmet ve paketleme', 'KDV hariç. Yalnız kârı hesaplanan satışlar.'],
  komisyon: ['Komisyon', 'KDV hariç.'],
  kargo: ['Kargo', 'KDV hariç.'],
  hizmet: ['Hizmet ve işlem bedeli', 'KDV hariç.'],
  hizmetpaket: ['Hizmet ve paketleme', 'KDV hariç hizmet bedeli ile siparişte kullanılan paketleme.'],
  maliyetkesinti: ['Maliyet ve kesinti', 'Ürün maliyeti ile komisyon, kargo, hizmet ve paketleme. KDV hariç.'],
  paketleme: ['Paketleme', 'KDV hariç. Siparişte kullanılan koli ve malzeme.'],
  urunkari: ['Ürün kârı', 'Gelirden maliyet ve kesintiler düşülmüş tutar.'],
  eksik: ['Kâra katılmayan satışlar', 'Maliyeti veya komisyonu eksik olduğu için beklemede.'],
  gider: ['Dönem giderleri', 'KDV hariç reklam, iade, hasar ve diğer giderler.'],
  netkar: ['Net kâr', 'Ürün kârından dönem giderleri düşülür. Vergi öncesi.'],
} as const;
export type KaynakTuru = keyof typeof KAYNAK_TURLERI;

export type KaynakSatiri = { anahtar: string; tarih: string; ad: string; alt?: string; tutar: number; kanal?: DefterSatiri['kanal']; siparisNo?: string; kayit: 'satis' | 'gider'; tahmini?: boolean };
export type HaricSatir = Omit<KaynakSatiri, 'tutar'> & { tutar?: number; neden: string };
export type KarKaynagi = { tur: KaynakTuru; toplam: number; satirlar: KaynakSatiri[]; satirToplami: number; yuvarlama: number; haric: HaricSatir[] };

type Ozet = DefterToplami & { faaliyetGideri?: number; faaliyetKari?: number; siparisDisiKesinti?: number };
const pazarKesintisi = (r: DefterSatiri) => (r.kesintiKdvHaric ?? 0) - (r.paketlemeKdvHaric ?? 0);
/** Satırın KDV hariç kesintisi, KDV dahil paylarla bölünür (defterToplami ile aynı kural) */
const bol = (r: DefterSatiri, pay: number) => { const b = r.komisyon + r.kargo + r.hizmet; return b ? Math.round(pazarKesintisi(r) * pay / b) : 0; };

const eksikNedeni = (r: DefterSatiri) => r.tur === 'satis' && r.maliyetKaynagi === 'eksik' ? 'Satış günündeki alış maliyeti girilmemiş' : r.not || 'Komisyon veya kesinti bilgisi eksik';

export function karKaynagi(tur: KaynakTuru, g: { defter: DefterSatiri[]; ozet: Ozet; giderler?: Gider[]; giderAdi?: (k: Gider['kategori']) => string }): KarKaynagi {
  const { defter, ozet } = g;
  const satir = (r: DefterSatiri, tutar: number): KaynakSatiri => ({
    anahtar: r.anahtar, tarih: r.gun, ad: r.urunAdi, kanal: r.kanal, siparisNo: r.siparisNo, tutar, kayit: 'satis', tahmini: r.durum === 'tahmini' || !!r.paketlemeEksik,
    alt: r.tur === 'iade' ? 'İade/iptal ters kaydı' : r.tur === 'iade-kaybi' ? 'İade kaybı: geri alınamayan kargo ve kesinti' : `${r.adet} adet`,
  });
  const karli = defter.filter((r) => r.netKar !== undefined);
  const bekleyen = (): HaricSatir[] => defter.filter((r) => r.netKar === undefined).map((r) => ({ ...satir(r, r.kdvHaricGelir), neden: eksikNedeni(r) }));
  const giderler = g.giderler ?? [];
  const giderSatiri = (x: Gider, isaret: 1 | -1): KaynakSatiri => ({
    anahtar: 'gider:' + x.id, tarih: x.tarih, ad: x.not || g.giderAdi?.(x.kategori) || x.kategori, alt: x.not ? g.giderAdi?.(x.kategori) : undefined, tutar: isaret * (x.tutar - (x.kdv ?? 0)), kayit: 'gider',
  });
  const faaliyet = giderler.filter((x) => (FAALIYET_GIDERLERI as readonly string[]).includes(x.kategori));
  const disi = ozet.siparisDisiKesinti ?? 0;
  const disiSatiri = (isaret: 1 | -1): KaynakSatiri[] => disi ? [{ anahtar: 'ty-disi', tarih: '', ad: 'Trendyol sipariş dışı kesintileri', alt: 'Reklam, ceza ve benzeri · ekstreden', tutar: isaret * disi, kayit: 'gider' }] : [];
  const haricGider = (): HaricSatir[] => giderler.filter((x) => !faaliyet.includes(x)).map((x) => ({ ...giderSatiri(x, 1), tutar: x.tutar, neden: x.kategori === 'reklam-bakiye' ? 'Bakiye yüklemesi ön ödemedir; harcanınca gider olur' : 'Satış defterinde zaten var; ikinci kez düşülmez' }));

  const [toplam, satirlar, haric]: [number, KaynakSatiri[], HaricSatir[]] =
    tur === 'satis' ? [ozet.musteriOdedigi, defter.map((r) => satir(r, r.musteriOdedigi)), []]
    : tur === 'gelir' ? [ozet.kdvHaricGelir, defter.map((r) => satir(r, r.kdvHaricGelir)), []]
    : tur === 'maliyet' ? [ozet.karliMaliyet, karli.map((r) => satir(r, r.maliyet ?? 0)), bekleyen()]
    : tur === 'kesinti' ? [ozet.karliKesinti, karli.map((r) => satir(r, r.kesintiKdvHaric ?? 0)), bekleyen()]
    : tur === 'komisyon' ? [ozet.karliKomisyon, karli.map((r) => satir(r, bol(r, r.komisyon))), bekleyen()]
    : tur === 'kargo' ? [ozet.karliKargo, karli.map((r) => satir(r, bol(r, r.kargo))), bekleyen()]
    : tur === 'hizmet' ? [ozet.karliHizmet, karli.map((r) => satir(r, pazarKesintisi(r) - bol(r, r.komisyon) - bol(r, r.kargo))), bekleyen()]
    : tur === 'hizmetpaket' ? [ozet.karliHizmet + ozet.karliPaketleme, karli.map((r) => satir(r, (r.kesintiKdvHaric ?? 0) - bol(r, r.komisyon) - bol(r, r.kargo))), bekleyen()]
    : tur === 'maliyetkesinti' ? [ozet.karliMaliyet + ozet.karliKesinti, karli.map((r) => satir(r, (r.maliyet ?? 0) + (r.kesintiKdvHaric ?? 0))), bekleyen()]
    : tur === 'paketleme' ? [ozet.karliPaketleme, karli.map((r) => satir(r, r.paketlemeKdvHaric ?? 0)), bekleyen()]
    : tur === 'urunkari' ? [ozet.netKar, karli.map((r) => satir(r, r.netKar!)), bekleyen()]
    : tur === 'eksik' ? [ozet.eksikGelir, defter.filter((r) => r.netKar === undefined).map((r) => ({ ...satir(r, r.kdvHaricGelir), alt: eksikNedeni(r) })), []]
    : tur === 'gider' ? [ozet.faaliyetGideri ?? 0, [...faaliyet.map((x) => giderSatiri(x, 1)), ...disiSatiri(1)], haricGider()]
    : [ozet.faaliyetKari ?? ozet.netKar, [...karli.map((r) => satir(r, r.netKar!)), ...faaliyet.map((x) => giderSatiri(x, -1)), ...disiSatiri(-1)], [...bekleyen(), ...haricGider()]];
  const dolu = satirlar.filter((x) => x.tutar !== 0).sort((a, b) => b.tarih.localeCompare(a.tarih) || Math.abs(b.tutar) - Math.abs(a.tutar));
  const satirToplami = dolu.reduce((t, x) => t + x.tutar, 0);
  return { tur, toplam, satirlar: dolu, satirToplami, yuvarlama: toplam - satirToplami, haric: haric.sort((a, b) => b.tarih.localeCompare(a.tarih)) };
}
