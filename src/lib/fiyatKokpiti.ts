import type { BuyboxGoruntusu, BuyboxOnerisi } from './buybox';
import type { KampanyaOzeti } from './kampanya';
import type { KampanyaSonucu } from './kampanyaHesabi';
import type { UrunKanalHesabi } from './fiyatMotoru';
import type { DefterKanali, DefterSatiri } from './satisDefteri';

type Hesap = NonNullable<UrunKanalHesabi['hesap']>;
type Gerceklesen = {
  adet: number;
  kesinAdet: number;
  kesinKar: number;
  tahminiAdet: number;
  tahminiKar: number;
  sonFiyat: number;
  sonSatisZamani: number;
  sonIndirim: number;
  sonKargo: number;
};

export type KokpitKanali = {
  ad: string;
  bolge: 'web' | 'ty' | 'hb';
  fiyat?: number;
  hesap?: Hesap;
  kampanya?: KampanyaOzeti;
  buybox?: BuyboxOnerisi;
  goruntu?: BuyboxGoruntusu;
  oneriler: [number | undefined, number | undefined];
  eksikler?: string[];
  durum: string;
  gerceklesen?: Gerceklesen;
  satisOkundu: boolean;
  vade?: number;
  oranBp?: number;
  oranKaynak?: string;
};

export function fiyatKokpitiOzet(k: Pick<KokpitKanali, 'hesap' | 'kampanya' | 'fiyat'>) {
  const h = k.kampanya ? k.kampanya.sonuc.hesap : k.hesap;
  const fiyat = k.kampanya?.sonuc.musteri ?? k.fiyat;
  return {
    hesap: h,
    musteri: fiyat === undefined ? undefined : fiyat + (h?.musteriKargo ?? 0),
    kesinti: h && !h.kargoBulunamadi ? h.kesintiNet + h.kesintiKdv + h.stopaj : undefined,
    yatan: h && !h.kargoBulunamadi ? h.hesabaYatan : undefined,
  };
}

type DokumKalemi = { ad: string; tutar?: number; not?: string; vurgu?: boolean };

export function fiyatKokpitiDokum(fiyat: number | undefined, maliyet: number | undefined, sonuc: KampanyaSonucu | undefined, hesap: Hesap | undefined, web: boolean): DokumKalemi[] {
  const musteri = sonuc?.musteri ?? fiyat;
  return [
    { ad: 'Liste fiyatı', tutar: fiyat },
    ...(sonuc?.uygulanan ?? []).map(k => ({ ad: k.ad, tutar: -k.indirim, not: `Satıcı ${(k.satici / 100).toLocaleString('tr-TR')} TL · Kanal ${(k.platform / 100).toLocaleString('tr-TR')} TL` })),
    ...(hesap?.musteriKargo ? [{ ad: 'Müşterinin ödediği kargo', tutar: hesap.musteriKargo }] : []),
    { ad: 'Müşteri öder', tutar: musteri === undefined ? undefined : musteri + (hesap?.musteriKargo ?? 0), vurgu: true },
    ...(sonuc?.uygulanan.length ? [{ ad: 'Satıcının karşıladığı indirim', tutar: -sonuc.saticiIndirimi }] : []),
    ...(sonuc?.platformIndirimi ? [{ ad: 'Pazaryerinin karşıladığı indirim', tutar: sonuc.platformIndirimi }] : []),
    ...(hesap?.kalemler ?? []).map(k => ({
      ad: web && k.ad === 'Komisyon' ? 'Kart komisyonu (PayTR)' : k.ad,
      tutar: k.ad === 'Kargo' && hesap?.kargoBulunamadi ? undefined : 0 - (k.net + k.kdv),
    })),
    ...(hesap?.stopaj ? [{ ad: 'Stopaj', tutar: -hesap.stopaj }] : []),
    { ad: 'Hesaba yatan', tutar: hesap && !hesap.kargoBulunamadi ? hesap.hesabaYatan : undefined, vurgu: true },
    { ad: 'Satıcı geliri (KDV dahil)', tutar: hesap?.tahsilat },
    { ad: 'Satış geliri (KDV hariç)', tutar: hesap?.kdvHaricSatis },
    { ad: 'Kesintilerin KDV’si', tutar: hesap && !hesap.kargoBulunamadi ? hesap.kesintiKdv : undefined },
    { ad: 'Alış (KDV hariç)', tutar: maliyet },
    { ad: 'Paketleme (KDV hariç)', tutar: hesap?.paketleme },
    { ad: 'Satış KDV’si', tutar: hesap?.satisKdv },
    { ad: 'Net kâr (KDV hariç)', tutar: hesap?.netKar, vurgu: true },
  ];
}

export function fiyatKokpitiSatislari(satirlar: DefterSatiri[]) {
  const urunler = new Map<string, Partial<Record<DefterKanali, Gerceklesen>>>();
  for (const s of satirlar) {
    if (s.tur !== 'satis' || !s.urunId) continue;
    const kanallar = urunler.get(s.urunId) ?? {};
    urunler.set(s.urunId, kanallar);
    const g = kanallar[s.kanal] ??= { adet: 0, kesinAdet: 0, kesinKar: 0, tahminiAdet: 0, tahminiKar: 0, sonFiyat: 0, sonSatisZamani: -1, sonIndirim: 0, sonKargo: 0 };
    g.adet += s.adet;
    if (s.durum === 'kesin' && s.netKar !== undefined && !s.paketlemeEksik) {
      g.kesinKar += s.netKar;
      g.kesinAdet += s.adet;
    } else if (s.netKar !== undefined) {
      g.tahminiKar += s.netKar;
      g.tahminiAdet += s.adet;
    }
    if (s.zamanMs > g.sonSatisZamani) {
      g.sonSatisZamani = s.zamanMs;
      g.sonFiyat = s.birimSatisFiyati;
      g.sonIndirim = s.saticiIndirimi + s.kanalIndirimi;
      g.sonKargo = s.kargo;
    }
  }
  return urunler;
}
