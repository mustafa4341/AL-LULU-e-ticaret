/**
 * Satış kanalı özetleri: Web sitesi, Trendyol ve Hepsiburada ayrı ayrı ve birlikte.
 * Tutarlar kuruş cinsindendir (pazaryeri fiyatları kuruşlu olabilir). İptal, iade ve ödemesi
 * henüz onaylanmamış siparişler sayılmaz. Gün, sipariş tarihinin Türkiye saatine göre günüdür.
 */
import type { Siparis } from './sema';
import { finansGunu } from './finans';
import { onayliSatis } from './yonetimRapor';
import { KANALLAR, satisMi, satisTutari, type Kanal, type PazaryeriSiparisi } from './pazaryeri';

export type SatisKanali = 'web' | Kanal;
export const SATIS_KANALLARI: SatisKanali[] = ['web', 'trendyol', 'hepsiburada'];
export const KANAL_ADLARI: Record<SatisKanali, string> = { web: 'Web sitesi', ...KANALLAR };

export interface KanalToplami { kanal: SatisKanali; ad: string; adet: number; kurus: number }
export interface KanalOzeti { kanallar: KanalToplami[]; toplam: { adet: number; kurus: number } }

/** Sayılan satış kayıtları (iptal, iade, test ve ödemesi onaylanmamış hariç): toplamlar ve günlük grafik aynı listeden beslenir */
export function satisKayitlari(web: Siparis[], pazaryeri: PazaryeriSiparisi[]): { kanal: SatisKanali; gun: string; kurus: number }[] {
  const gun = (tarih: string) => finansGunu(new Date(tarih));
  return [
    ...web.filter((s) => !s.paytr?.test && onayliSatis(s)).map((s) => ({ kanal: 'web' as const, gun: gun(s.tarih), kurus: s.toplam * 100 })),
    ...pazaryeri.filter((s) => satisMi(s)).map((s) => ({ kanal: s.kanal, gun: gun(s.tarih), kurus: satisTutari(s) })),
  ];
}

export function kanalToplamlari(web: Siparis[], pazaryeri: PazaryeriSiparisi[], bas: string, son: string): KanalOzeti {
  const tablo = Object.fromEntries(SATIS_KANALLARI.map((k) => [k, { kanal: k, ad: KANAL_ADLARI[k], adet: 0, kurus: 0 }])) as Record<SatisKanali, KanalToplami>;
  for (const s of satisKayitlari(web, pazaryeri)) {
    if (s.gun < bas || s.gun > son) continue;
    tablo[s.kanal].adet++;
    tablo[s.kanal].kurus += s.kurus;
  }
  const kanallar = SATIS_KANALLARI.map((k) => tablo[k]);
  return { kanallar, toplam: { adet: kanallar.reduce((t, k) => t + k.adet, 0), kurus: kanallar.reduce((t, k) => t + k.kurus, 0) } };
}
