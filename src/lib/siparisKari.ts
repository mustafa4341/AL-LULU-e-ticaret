/**
 * Tek siparişin kârı. Formül YOK: satış defterinin bu siparişe ait satırları toplanır; Satış ve Kârlılık ekranı ve Excel ile aynı sonuç.
 */
import type { Finans } from './finans';
import { gelirDagilimi } from './genelBakis';
import type { EnvanterAyarlari, PazaryeriSiparisi } from './pazaryeri';
import { defterToplami, satisDefteri } from './satisDefteri';
import type { Magaza, Siparis } from './sema';

export function siparisKari(g: { web?: Siparis; pazaryeri?: PazaryeriSiparisi; magaza: Magaza; finans?: Finans; envanter?: EnvanterAyarlari }) {
  if (!g.finans) return { durum: 'okunamadi' as const };
  const satirlar = satisDefteri({ webSiparisleri: g.web ? [g.web] : [], pazaryeriSiparisleri: g.pazaryeri ? [g.pazaryeri] : [], magaza: g.magaza, finans: g.finans, envanter: g.envanter });
  if (!satirlar.length) return { durum: 'yok' as const };
  if (satirlar.some((r) => r.netKar === undefined)) return { durum: 'eksik' as const };
  const iadeli = satirlar.some((r) => r.tur !== 'satis');
  const t = defterToplami(satirlar);
  const nedenler: string[] = [];
  if (satirlar.some(r => r.kargoTahmini)) nedenler.push('Kargo tutarı tahmini');
  if (satirlar.some(r => r.hizmetTahmini)) nedenler.push('Hizmet bedeli tahmini');
  if (satirlar.some(r => r.paketlemeEksik)) nedenler.push('Paketleme maliyeti eksik');
  if (satirlar.some(r => r.durum !== 'kesin')) nedenler.push('Satış defteri henüz kesinleşmedi');
  return {
    durum: nedenler.length ? 'tahmini' as const : 'kesin' as const,
    nedenler,
    net: satirlar.reduce((n, r) => n + (r.netKar ?? 0), 0), iadeli, marj: iadeli ? undefined : t.marj,
    dagilim: iadeli ? undefined : gelirDagilimi(t),
  };
}
export type SiparisKari = ReturnType<typeof siparisKari>;
