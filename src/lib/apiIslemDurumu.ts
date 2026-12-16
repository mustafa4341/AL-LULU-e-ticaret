/**
 * Belirsiz API sonuçları ortak standardı (Paket D · PD-02).
 *
 * Trendyol, Hepsiburada, GİB ve PayTR entegrasyonlarında ortak kural:
 *   1. İşlem gönderildi / yanıt bekleniyor iken mükerrer gönderim yapılmaz.
 *   2. Zaman aşımı veya kesinti sonrası sonuç "belirsiz" işaretlenir; kör tekrar YASAKTIR.
 *   3. Karşı taraf sorgulama uç noktası destekliyorsa ÖNCE SORGULANIR; ancak işlemin karşı tarafta
 *      gerçekleşmediği kanıtlanırsa güvenli tekrar açılır.
 *   4. Karşı taraf sorgulama desteklemiyorsa kesin başarı veya güvenli tekrar varsayılmaz;
 *      durum zorunlu olarak "manuel-inceleme" olur.
 */

export type ApiIslemDurumKodu =
  | 'gonderildi'
  | 'yanit-bekleniyor'
  | 'belirsiz'
  | 'sorgulaniyor'
  | 'dogrulandi'
  | 'guvenli-tekrar'
  | 'manuel-inceleme';

export type ApiSonrakiAdim = 'bekle' | 'once-sorgula' | 'tamam' | 'tekrar-gonder' | 'manuel-incele';

export type ApiIslemKarari = {
  kod: ApiIslemDurumKodu;
  etiket: string;
  ton: 'mavi' | 'turuncu' | 'kirmizi' | 'yesil' | 'gri';
  tekrarIzin: boolean;
  sonrakiAdim: ApiSonrakiAdim;
  aciklama: string;
};

export const API_ISLEM_ETIKETLERI: Record<ApiIslemDurumKodu, { etiket: string; ton: ApiIslemKarari['ton'] }> = {
  gonderildi: { etiket: 'İşlem gönderildi', ton: 'mavi' },
  'yanit-bekleniyor': { etiket: 'Yanıt bekleniyor', ton: 'mavi' },
  belirsiz: { etiket: 'Sonuç belirsiz', ton: 'kirmizi' },
  sorgulaniyor: { etiket: 'Karşı taraftan sorgulanıyor', ton: 'mavi' },
  dogrulandi: { etiket: 'Doğrulandı', ton: 'yesil' },
  'guvenli-tekrar': { etiket: 'Güvenli tekrar mümkün', ton: 'turuncu' },
  'manuel-inceleme': { etiket: 'Manuel inceleme gerekli', ton: 'kirmizi' },
};

export function apiTekrarKarari(girdi: {
  durum: ApiIslemDurumKodu;
  sorgulanabilir: boolean;
  zamanAsimi?: boolean;
  kaliciHata?: boolean;
  karsiTarafKanitYok?: boolean;
}): ApiIslemKarari {
  const { sorgulanabilir, zamanAsimi, kaliciHata, karsiTarafKanitYok } = girdi;
  let kod = girdi.durum;

  if (zamanAsimi && kod !== 'dogrulandi') {
    kod = sorgulanabilir ? 'belirsiz' : 'manuel-inceleme';
  }
  if (kaliciHata) {
    kod = 'manuel-inceleme';
  }
  if (kod === 'belirsiz' && !sorgulanabilir) {
    kod = 'manuel-inceleme';
  }

  if (kod === 'dogrulandi') {
    return {
      kod,
      ...API_ISLEM_ETIKETLERI[kod],
      tekrarIzin: false,
      sonrakiAdim: 'tamam',
      aciklama: 'İşlem karşı taraftan doğrulandı; yeniden gönderilmez.',
    };
  }
  if (kod === 'gonderildi' || kod === 'yanit-bekleniyor' || kod === 'sorgulaniyor') {
    return {
      kod,
      ...API_ISLEM_ETIKETLERI[kod],
      tekrarIzin: false,
      sonrakiAdim: 'bekle',
      aciklama: 'İşlem sürüyor veya karşı taraftan yanıt bekleniyor. Mükerrer kayıt riskine karşı yeniden göndermeyin.',
    };
  }
  if (kod === 'belirsiz') {
    return {
      kod,
      ...API_ISLEM_ETIKETLERI[kod],
      tekrarIzin: false,
      sonrakiAdim: 'once-sorgula',
      aciklama: 'Zaman aşımı veya belirsiz yanıt. Tekrar göndermeden önce karşı tarafın durumunu sorgulayın.',
    };
  }
  if (kod === 'guvenli-tekrar') {
    if (!karsiTarafKanitYok && zamanAsimi) {
      return {
        kod: sorgulanabilir ? 'belirsiz' : 'manuel-inceleme',
        ...API_ISLEM_ETIKETLERI[sorgulanabilir ? 'belirsiz' : 'manuel-inceleme'],
        tekrarIzin: false,
        sonrakiAdim: sorgulanabilir ? 'once-sorgula' : 'manuel-incele',
        aciklama: 'İşlemin karşı tarafta uygulanmadığı doğrulanmadan tekrar gönderilemez.',
      };
    }
    return {
      kod,
      ...API_ISLEM_ETIKETLERI[kod],
      tekrarIzin: true,
      sonrakiAdim: 'tekrar-gonder',
      aciklama: 'Geçici kesinti veya karşı tarafta kayıt oluşmadığı doğrulandı; güvenli yeniden deneme yapılabilir.',
    };
  }
  return {
    kod: 'manuel-inceleme',
    ...API_ISLEM_ETIKETLERI['manuel-inceleme'],
    tekrarIzin: false,
    sonrakiAdim: 'manuel-incele',
    aciklama: sorgulanabilir
      ? 'Kalıcı hata veya çelişki var. Kaydı inceleyip düzelttikten sonra işlem yapın.'
      : 'Bu servis otomatik durum sorgulamayı desteklemiyor; karşı panelden elle doğrulamadan tekrar göndermeyin.',
  };
}

/** Kanal stok gönderimi için ortak belirsiz API kararı (Trendyol/HB batch sorgulanabilir). */
export function stokApiDurumu(girdi: {
  bekleyen?: { id: string; tarih: string };
  eskiMi?: boolean;
  hata?: string;
}): ApiIslemKarari {
  if (girdi.bekleyen) {
    if (girdi.eskiMi || girdi.bekleyen.id === 'gonderim-bekleniyor') {
      return apiTekrarKarari({ durum: 'belirsiz', sorgulanabilir: true, zamanAsimi: true });
    }
    return apiTekrarKarari({ durum: 'yanit-bekleniyor', sorgulanabilir: true });
  }
  if (girdi.hata) {
    return apiTekrarKarari({ durum: 'manuel-inceleme', sorgulanabilir: true, kaliciHata: true });
  }
  return apiTekrarKarari({ durum: 'dogrulandi', sorgulanabilir: true });
}

/** Kanal fiyat gönderimi için ortak API kararı. */
export function fiyatApiDurumu(girdi: {
  fiyatIstek?: string;
  fiyatHata?: string;
  fiyatOnay?: string;
  zamanAsimi?: boolean;
}): ApiIslemKarari {
  if (girdi.fiyatHata) return apiTekrarKarari({ durum: 'manuel-inceleme', sorgulanabilir: true, kaliciHata: true });
  if (girdi.fiyatIstek) {
    return apiTekrarKarari({
      durum: girdi.zamanAsimi ? 'belirsiz' : 'yanit-bekleniyor',
      sorgulanabilir: true,
      zamanAsimi: girdi.zamanAsimi,
    });
  }
  if (girdi.fiyatOnay) return apiTekrarKarari({ durum: 'dogrulandi', sorgulanabilir: true });
  return apiTekrarKarari({ durum: 'gonderildi', sorgulanabilir: true });
}

/** GİB ve pazaryeri fatura iletimi için ortak API kararı. */
export function faturaApiDurumu(girdi: {
  iletimDurum: 'bekliyor' | 'gonderildi' | 'hata' | 'elle' | 'yok';
  sonuc?: 'isleniyor' | 'kabul' | 'kanal' | 'gecici' | 'kalici' | 'inceleme';
  kanalSorgulanabilir?: boolean;
}): ApiIslemKarari {
  const sorgulanabilir = girdi.kanalSorgulanabilir !== false;
  if (girdi.sonuc === 'isleniyor') return apiTekrarKarari({ durum: 'yanit-bekleniyor', sorgulanabilir });
  if (girdi.iletimDurum === 'gonderildi') {
    if (girdi.sonuc === 'kanal') return apiTekrarKarari({ durum: 'dogrulandi', sorgulanabilir });
    if (girdi.sonuc === 'kabul') return apiTekrarKarari({ durum: 'sorgulaniyor', sorgulanabilir });
    return apiTekrarKarari({ durum: 'dogrulandi', sorgulanabilir });
  }
  if (girdi.iletimDurum === 'hata') {
    if (girdi.sonuc === 'gecici') return apiTekrarKarari({ durum: 'guvenli-tekrar', sorgulanabilir, karsiTarafKanitYok: true });
    if (girdi.sonuc === 'kalici') return apiTekrarKarari({ durum: 'manuel-inceleme', sorgulanabilir, kaliciHata: true });
    return apiTekrarKarari({ durum: 'belirsiz', sorgulanabilir, zamanAsimi: true });
  }
  if (girdi.iletimDurum === 'elle' || girdi.iletimDurum === 'yok') {
    return apiTekrarKarari({ durum: 'dogrulandi', sorgulanabilir });
  }
  return apiTekrarKarari({ durum: 'gonderildi', sorgulanabilir });
}

/** PayTR ödeme/iade belirsiz yanıtı: iade sorgulanamıyorsa asla kör tekrar yapılmaz. */
export function paytrApiDurumu(girdi: {
  durum: 'bekliyor' | 'onayli' | 'belirsiz' | 'hata';
  sorgulanabilir?: boolean;
}): ApiIslemKarari {
  const sorgulanabilir = Boolean(girdi.sorgulanabilir);
  if (girdi.durum === 'onayli') return apiTekrarKarari({ durum: 'dogrulandi', sorgulanabilir });
  if (girdi.durum === 'bekliyor') return apiTekrarKarari({ durum: 'yanit-bekleniyor', sorgulanabilir });
  if (girdi.durum === 'belirsiz') return apiTekrarKarari({ durum: 'belirsiz', sorgulanabilir, zamanAsimi: true });
  return apiTekrarKarari({ durum: 'manuel-inceleme', sorgulanabilir, kaliciHata: true });
}
