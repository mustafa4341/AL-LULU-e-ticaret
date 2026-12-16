/**
 * Fiyatlandırma Deneme (Prova) Modu yardımcısı (Paket A, 15.12.2026).
 *
 * Kural: İkinci bir finansal hesaplama motoru YOKTUR. Tüm hesaplar mevcut ortak fiyat motorunun
 * (hepsiburadaTarife.satisHesabi / zararsizFiyat / marjFiyati + kampanyaHesabi) üzerinde çalışır.
 * Sunucu (SSR) ve tarayıcı (istemci) birebir aynı fonksiyonu kullanır; hiçbir kayıt yazmaz, kanala göndermez.
 */
import { girdiAc, marjFiyati, zararsizFiyat, type PaketliGirdi } from './hepsiburadaTarife';
import { kampanyaHesabi, type KampanyaSonucu } from './kampanyaHesabi';

export type ProvaKanali = 'web' | 'ty' | 'hb';

export type ProvaKanalGirdisi = {
  kanal: ProvaKanali;
  paket: PaketliGirdi;
  fiyatKurus?: number;
  mevcutFiyatKurus?: number;
  kampanyalar?: Parameters<typeof kampanyaHesabi>[1];
  hedefMarj: number;
  minMarj: number;
  alisDahilKurus?: number;
  paketlemeBrutKurus?: number;
};

export type ProvaKanalSonucu = {
  kanal: ProvaKanali;
  fiyat?: number;
  musteriOder?: number;
  musteriKargo?: number;
  komisyon?: number;
  komisyonNet?: number;
  oranBp?: number;
  kargo?: number;
  kargoNet?: number;
  kargoBulunamadi: boolean;
  hizmet?: number;
  hizmetNet?: number;
  paketleme?: number;
  paketlemeBrut?: number;
  satisKdv?: number;
  kesintiKdv?: number;
  kdvFarki?: number;
  stopaj?: number;
  /** Beklenen hakediş (KDV dahil, kesintiler ve stopaj sonrası hesaba yatacak) */
  hesabaYatan?: number;
  /** Ürün satış kârı (KDV hariç) */
  netKar?: number;
  /** Stopaj sonrası net nakit etkisi (netKar − stopaj); KDV öncesi brüt nakit ayrıca verilir */
  nakitFarki?: number;
  /** Hakediş − KDV dahil alış − KDV dahil paketleme (KDV ödemesi öncesi kasada kalan) */
  brutNakit?: number;
  marj?: number;
  /** Mevcut fiyattaki net kâra göre fark (kuruş) */
  karFarki?: number;
  /** Mevcut fiyata göre fiyat farkı (kuruş) */
  fiyatFarki?: number;
  /** Başabaş (%0 kâr — güvenli alt sınır, kuruş) */
  basaBas?: number;
  /** Ücretsiz kargo veya barem kırılmasındaki zarar aralıkları */
  kayipAraliklari: [number, number][];
  /** Minimum kabul edilebilir kârlı fiyat (minMarj üzerinden, başabaştan ayrı) */
  minKabulFiyat?: number;
  /** Hedef kâr fiyatı (hedefMarj üzerinden) */
  hedefFiyat?: number;
  uygulananKampanya: KampanyaSonucu['uygulanan'];
  durum: 'bos' | 'eksik' | 'zarar' | 'min-alti' | 'hedef-alti' | 'uygun';
};

export function provaKanalHesapla(g: ProvaKanalGirdisi): ProvaKanalSonucu {
  const acik = girdiAc(g.paket);
  const tamGirdi = acik.oranBp === undefined ? undefined : { ...acik, oranBp: acik.oranBp };
  const zararsiz = tamGirdi ? zararsizFiyat(tamGirdi, 0) : { kayipAraliklari: [] as [number, number][] };
  const basaBas = zararsiz.guvenliAlt;
  const minKabulFiyat = tamGirdi ? (g.minMarj > 0 ? marjFiyati(tamGirdi, g.minMarj) : basaBas) : undefined;
  const hedefFiyat = tamGirdi ? marjFiyati(tamGirdi, g.hedefMarj) : undefined;

  const kamp = g.kampanyalar ?? [];
  const mevcutSonuc = g.mevcutFiyatKurus && g.mevcutFiyatKurus > 0
    ? kampanyaHesabi(g.mevcutFiyatKurus, kamp, acik)
    : undefined;

  if (!g.fiyatKurus || g.fiyatKurus <= 0) {
    return {
      kanal: g.kanal,
      kargoBulunamadi: false,
      basaBas,
      kayipAraliklari: zararsiz.kayipAraliklari,
      minKabulFiyat,
      hedefFiyat,
      uygulananKampanya: [],
      durum: 'bos',
    };
  }

  const sonuc = kampanyaHesabi(g.fiyatKurus, kamp, acik);
  const h = sonuc.hesap;
  const komKalem = h?.kalemler[0];
  const kargoKalem = h?.kalemler[1];
  const hizmetKalemleri = h ? h.kalemler.slice(2) : [];
  const komisyon = komKalem ? komKalem.net + komKalem.kdv : undefined;
  const kargo = h && !h.kargoBulunamadi && kargoKalem ? kargoKalem.net + kargoKalem.kdv : undefined;
  const hizmet = h ? hizmetKalemleri.reduce((t, x) => t + x.net + x.kdv, 0) : undefined;
  const hizmetNet = h ? hizmetKalemleri.reduce((t, x) => t + x.net, 0) : undefined;
  const hesabaYatan = h && !h.kargoBulunamadi ? h.hesabaYatan : undefined;
  const netKar = h?.netKar;
  const marj = h?.marj;
  const stopaj = h?.stopaj;
  const nakitFarki = netKar !== undefined && stopaj !== undefined ? netKar - stopaj : undefined;
  const brutNakit = hesabaYatan !== undefined && g.alisDahilKurus !== undefined
    ? hesabaYatan - g.alisDahilKurus - (g.paketlemeBrutKurus ?? 0)
    : undefined;
  const karFarki = netKar !== undefined && mevcutSonuc?.netKar !== undefined ? netKar - mevcutSonuc.netKar : undefined;
  const fiyatFarki = g.mevcutFiyatKurus !== undefined ? g.fiyatKurus - g.mevcutFiyatKurus : undefined;

  const durum: ProvaKanalSonucu['durum'] = netKar === undefined
    ? 'eksik'
    : netKar < 0
      ? 'zarar'
      : marj !== undefined && marj < g.minMarj
        ? 'min-alti'
        : marj !== undefined && marj < g.hedefMarj
          ? 'hedef-alti'
          : 'uygun';

  return {
    kanal: g.kanal,
    fiyat: g.fiyatKurus,
    musteriOder: sonuc.musteri + (h?.musteriKargo ?? 0),
    musteriKargo: h?.musteriKargo,
    komisyon,
    komisyonNet: komKalem?.net,
    oranBp: sonuc.oranBp,
    kargo,
    kargoNet: h && !h.kargoBulunamadi ? kargoKalem?.net : undefined,
    kargoBulunamadi: Boolean(h?.kargoBulunamadi),
    hizmet,
    hizmetNet,
    paketleme: h?.paketleme,
    paketlemeBrut: g.paketlemeBrutKurus,
    satisKdv: h?.satisKdv,
    kesintiKdv: h && !h.kargoBulunamadi ? h.kesintiKdv : undefined,
    kdvFarki: h && !h.kargoBulunamadi ? h.kdvFarki : undefined,
    stopaj,
    hesabaYatan,
    netKar,
    nakitFarki,
    brutNakit,
    marj,
    karFarki,
    fiyatFarki,
    basaBas,
    kayipAraliklari: zararsiz.kayipAraliklari,
    minKabulFiyat,
    hedefFiyat,
    uygulananKampanya: sonuc.uygulanan,
    durum,
  };
}
