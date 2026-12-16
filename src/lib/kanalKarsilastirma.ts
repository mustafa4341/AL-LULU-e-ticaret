import { KANAL_LISTESI } from './pazaryeri';
import type { KanalPanelVerisi } from './kanalPanel';

/** Bir ana ürün ve kanal için en fazla bir satır. Dış değişiklik kararı, son gönderimin önüne geçer. */
export function stokKarsilastirma(v: KanalPanelVerisi) {
  if (!v.depoHazir) return [];
  return KANAL_LISTESI.flatMap(kanal => {
    const d = v.durum(kanal);
    const dis = new Set(d.disStok.map(([id]) => id));
    return [
      ...d.disStok.map(([id, e]) => ({ kanal, id, kanalda: e.disStok!.stok, olmasi: v.hedefStok(kanal, id), karar: e.disStok!.karar, tur: 'dis' as const })),
      ...d.stokFarkli.filter(u => !dis.has(u.id)).map(u => ({ kanal, id: u.id, kanalda: d.k.urunler[u.id]!.bildirilen!, olmasi: v.hedefStok(kanal, u.id), karar: undefined, tur: 'gonderim' as const })),
    ];
  }).sort((a,b) => Number(fazlaStok(b)) - Number(fazlaStok(a)));
}

export const fazlaStok = (s: { kanalda: number; olmasi?: number }) => s.olmasi !== undefined && s.kanalda > s.olmasi;
export type StokFarki = ReturnType<typeof stokKarsilastirma>[number];
export type StokTeyitKodu = 'dogrulandi' | 'gonderildi-teyit-bekliyor' | 'belirsiz' | 'uyusmazlik';
export type StokTeyitDurumu = {
  kod: StokTeyitKodu;
  etiket: string;
  ton: 'yesil' | 'mavi' | 'turuncu' | 'kirmizi';
  aciklama: string;
};

/**
 * Kanal stok teyidi (Paket D · PD-03):
 * Stok güncellemesinin gönderilmesi ile kanalın bunu gerçekten uyguladığının doğrulanması ayrı durumlardır.
 */
export function stokTeyitDurumu(
  girdi: {
    kanalda?: number;
    olmasi?: number;
    bekleyenKuyrukta?: boolean;
    bekleyenEski?: boolean;
  },
): StokTeyitDurumu {
  if (girdi.bekleyenKuyrukta) {
    if (girdi.bekleyenEski) {
      return {
        kod: 'belirsiz',
        etiket: 'Sonuç belirsiz · önce sorgula',
        ton: 'kirmizi',
        aciklama: 'Stok gönderildi ancak kanal uzun süredir onay vermedi. Tekrar göndermeden önce satıcı panelini kontrol edin.',
      };
    }
    return {
      kod: 'gonderildi-teyit-bekliyor',
      etiket: 'Gönderildi · teyit bekleniyor',
      ton: 'mavi',
      aciklama: 'Stok güncellemesi kanala iletildi; kanalın yeni adedi uyguladığı henüz doğrulanmadı.',
    };
  }
  if (girdi.olmasi !== undefined && girdi.kanalda !== undefined && girdi.kanalda === girdi.olmasi) {
    return {
      kod: 'dogrulandi',
      etiket: 'Kanalda doğrulandı',
      ton: 'yesil',
      aciklama: 'Kanaldan okunan son stok adedi hedef stok ile birebir aynı.',
    };
  }
  return {
    kod: 'uyusmazlik',
    etiket: fazlaStok({ kanalda: girdi.kanalda ?? 0, olmasi: girdi.olmasi }) ? 'Fazla satış riski (uyuşmazlık)' : 'Kanalda fark var',
    ton: fazlaStok({ kanalda: girdi.kanalda ?? 0, olmasi: girdi.olmasi }) ? 'kirmizi' : 'turuncu',
    aciklama: 'Fiziksel depo düzeltmesi ile kanal uyuşmazlığı çözümü ayrı işlemlerdir.',
  };
}

export function stokKarari(s: StokFarki, v: KanalPanelVerisi) {
  if (s.olmasi === undefined) return 'Hedef doğrulanamadı';
  if (s.tur === 'gonderim') return 'Hedefle farklı';
  if (s.karar === 'al') return 'Siteye alınacak';
  if (s.karar === 'yoksay') return 'Sitedeki geçerli';
  const politika = v.ayar.kanallar[s.kanal].disStokPolitikasi;
  return politika === 'onayli' ? 'Kararınız bekleniyor' : politika === 'kapali' ? 'Sitedeki geçerli' : 'Otomatik kontrol';
}
