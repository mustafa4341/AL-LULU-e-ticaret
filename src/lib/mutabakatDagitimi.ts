/**
 * Çoktan çoğa Hakediş ↔ Banka Mutabakat Dağıtım Motoru (Paket E · PE-01).
 *
 * Kural: Kâr ≠ Hakediş ≠ Banka Tahsilatı.
 * Bu modül YALNIZCA nakit/mutabakat dağıtımını hesaplar; ürün satış kârını asla değiştirmez.
 *
 * Desteklenen 7 senaryo:
 *  1. Bir hakedişe birden fazla banka hareketi (1:N / parçalı ödeme)
 *  2. Bir banka hareketine birden fazla hakediş (N:1 / toplu havale dağıtımı)
 *  3. Kısmi ödeme (kalan bakiye açık durur)
 *  4. Eksik ödeme (açık fark ve gerekçe ile izlenir)
 *  5. Fazla ödeme (fazla tutar açık uyarı olur; kâr değişmez)
 *  6. Eşleşme iptali (silinmez; durum='iptal' olarak denetim izinde saklanır)
 *  7. Sonradan gelen kesintiler (kargo farkı, ceza, iade kesintisi ayrı satırda izlenir)
 */

export type MutabakatKanali = 'trendyol' | 'hepsiburada' | 'web';

export type HakedisBildirimi = {
  id: string;
  kanal: MutabakatKanali;
  kimlik: string;
  tarih: string;
  /** Kanalın bildirdiği brüt ödeme tutarı (kuruş) */
  tutarKurus: number;
  /** Eksik kapatma/onay notu varsa */
  kapaliEksikNeden?: string;
};

export type BankaHareketiKaydi = {
  id: string;
  kanal: MutabakatKanali | 'diger';
  tarih: string;
  /** Bankaya fiilen geçen tutar (kuruş) */
  tutarKurus: number;
  referans?: string;
  aciklama?: string;
};

export type BankaDagitimKaydi = {
  id: string;
  hakedisId: string;
  hareketId: string;
  /** Bu eşleşmeye ayrılan tutar (kuruş, > 0) */
  tutarKurus: number;
  durum: 'aktif' | 'iptal';
  olusturma: string;
  iptalTarihi?: string;
  iptalNedeni?: string;
  not?: string;
};

export type SonradanKesintiTur = 'kargo-farki' | 'ceza' | 'iade-kesintisi' | 'reklam' | 'diger';

export type SonradanKesintiKaydi = {
  id: string;
  hakedisId: string;
  tarih: string;
  tur: SonradanKesintiTur;
  /** Pozitif kuruş (hakedişten sonradan düşülen tutar) */
  tutarKurus: number;
  aciklama: string;
};

export type DagitimDurumu = 'eslesti' | 'kismi' | 'eksik' | 'fazla' | 'bekliyor';

export type HakedisMutabakatSonucu = {
  hakedis: HakedisBildirimi;
  bildirilenKurus: number;
  sonradanKesintiKurus: number;
  /** Sonradan kesintiler sonrası beklenen net nakit girişi */
  netBeklenenKurus: number;
  eslesenBankaKurus: number;
  /** netBeklenenKurus - eslesenBankaKurus (+ ise alacak açık, - ise fazla ödeme) */
  acikFarkKurus: number;
  durum: DagitimDurumu;
  aktifDagitimlar: BankaDagitimKaydi[];
  iptalDagitimlar: BankaDagitimKaydi[];
  kesintiler: SonradanKesintiKaydi[];
  /** Satış kârının otomatik değiştirilmediğini garanti eden değişmez bayrak */
  satisKariDegismedi: true;
};

export type BankaHareketiMutabakatSonucu = {
  hareket: BankaHareketiKaydi;
  toplamKurus: number;
  dagitilanKurus: number;
  kalanSerbestKurus: number;
  eslesenHakedisSayisi: number;
  asiriDagitimHatasi: boolean;
};

export type DagitimDogrulamaSonucu =
  | { gecerli: true }
  | { gecerli: false; hata: string };

/** Yeni bir dağıtım satırı eklenmeden önce tutarlılık ve aşırı dağıtım koruması uygular. */
export function dagitimKontrol(
  aday: Pick<BankaDagitimKaydi, 'hakedisId' | 'hareketId' | 'tutarKurus'>,
  hakedisler: readonly HakedisBildirimi[],
  hareketler: readonly BankaHareketiKaydi[],
  mevcutDagitimlar: readonly BankaDagitimKaydi[],
): DagitimDogrulamaSonucu {
  if (!Number.isInteger(aday.tutarKurus) || aday.tutarKurus <= 0) {
    return { gecerli: false, hata: 'Dağıtım tutarı pozitif tam kuruş olmalıdır.' };
  }
  const hakedis = hakedisler.find((h) => h.id === aday.hakedisId);
  if (!hakedis) return { gecerli: false, hata: 'Hakediş kaydı bulunamadı.' };
  const hareket = hareketler.find((b) => b.id === aday.hareketId);
  if (!hareket) return { gecerli: false, hata: 'Banka hareketi bulunamadı.' };
  if (hareket.kanal !== 'diger' && hareket.kanal !== hakedis.kanal) {
    return { gecerli: false, hata: 'Farklı satış kanallarına ait hakediş ve banka hareketi doğrudan eşleştirilemez.' };
  }
  const mevcutKullanim = mevcutDagitimlar
    .filter((d) => d.durum === 'aktif' && d.hareketId === hareket.id)
    .reduce((t, d) => t + d.tutarKurus, 0);
  if (mevcutKullanim + aday.tutarKurus > hareket.tutarKurus) {
    return {
      gecerli: false,
      hata: `Banka hareketi bakiyesi yetersiz: kalan ${hareket.tutarKurus - mevcutKullanim} kuruş, istenen ${aday.tutarKurus} kuruş.`,
    };
  }
  return { gecerli: true };
}

/**
 * Tüm hakedişleri, banka hareketlerini, çoktan çoğa dağıtımları ve sonradan kesintileri hesaplar.
 * İptal edilen dağıtımlar bakiyeden düşülür ancak denetim izi için ayrı listede saklanır.
 */
export function mutabakatHesapla(
  hakedisler: readonly HakedisBildirimi[],
  hareketler: readonly BankaHareketiKaydi[],
  dagitimlar: readonly BankaDagitimKaydi[],
  sonradanKesintiler: readonly SonradanKesintiKaydi[] = [],
): {
  hakedisSonuclari: HakedisMutabakatSonucu[];
  hareketSonuclari: BankaHareketiMutabakatSonucu[];
  ozet: {
    toplamBildirilenKurus: number;
    toplamSonradanKesintiKurus: number;
    toplamNetBeklenenKurus: number;
    toplamEslesenBankaKurus: number;
    toplamAcikAlacakKurus: number;
    toplamFazlaOdemeKurus: number;
    serbestBankaKurus: number;
    iptalDagitimSayisi: number;
  };
} {
  const hakedisSonuclari: HakedisMutabakatSonucu[] = hakedisler.map((hakedis) => {
    const tumu = dagitimlar.filter((d) => d.hakedisId === hakedis.id);
    const aktifDagitimlar = tumu.filter((d) => d.durum === 'aktif');
    const iptalDagitimlar = tumu.filter((d) => d.durum === 'iptal');
    const kesintiler = sonradanKesintiler.filter((k) => k.hakedisId === hakedis.id);

    const sonradanKesintiKurus = kesintiler.reduce((t, k) => t + k.tutarKurus, 0);
    const netBeklenenKurus = hakedis.tutarKurus - sonradanKesintiKurus;
    const eslesenBankaKurus = aktifDagitimlar.reduce((t, d) => t + d.tutarKurus, 0);
    const acikFarkKurus = netBeklenenKurus - eslesenBankaKurus;

    let durum: DagitimDurumu;
    if (eslesenBankaKurus === 0 && netBeklenenKurus > 0) {
      durum = 'bekliyor';
    } else if (acikFarkKurus === 0) {
      durum = 'eslesti';
    } else if (acikFarkKurus < 0) {
      durum = 'fazla';
    } else if (hakedis.kapaliEksikNeden) {
      durum = 'eksik';
    } else {
      durum = 'kismi';
    }

    return {
      hakedis,
      bildirilenKurus: hakedis.tutarKurus,
      sonradanKesintiKurus,
      netBeklenenKurus,
      eslesenBankaKurus,
      acikFarkKurus,
      durum,
      aktifDagitimlar,
      iptalDagitimlar,
      kesintiler,
      satisKariDegismedi: true,
    };
  });

  const hareketSonuclari: BankaHareketiMutabakatSonucu[] = hareketler.map((hareket) => {
    const aktifler = dagitimlar.filter((d) => d.durum === 'aktif' && d.hareketId === hareket.id);
    const dagitilanKurus = aktifler.reduce((t, d) => t + d.tutarKurus, 0);
    const kalanSerbestKurus = hareket.tutarKurus - dagitilanKurus;
    const benzersizHakedis = new Set(aktifler.map((d) => d.hakedisId));
    return {
      hareket,
      toplamKurus: hareket.tutarKurus,
      dagitilanKurus,
      kalanSerbestKurus,
      eslesenHakedisSayisi: benzersizHakedis.size,
      asiriDagitimHatasi: kalanSerbestKurus < 0,
    };
  });

  const ozet = {
    toplamBildirilenKurus: hakedisSonuclari.reduce((t, x) => t + x.bildirilenKurus, 0),
    toplamSonradanKesintiKurus: hakedisSonuclari.reduce((t, x) => t + x.sonradanKesintiKurus, 0),
    toplamNetBeklenenKurus: hakedisSonuclari.reduce((t, x) => t + x.netBeklenenKurus, 0),
    toplamEslesenBankaKurus: hakedisSonuclari.reduce((t, x) => t + x.eslesenBankaKurus, 0),
    toplamAcikAlacakKurus: hakedisSonuclari.reduce((t, x) => t + Math.max(0, x.acikFarkKurus), 0),
    toplamFazlaOdemeKurus: hakedisSonuclari.reduce((t, x) => t + Math.max(0, -x.acikFarkKurus), 0),
    serbestBankaKurus: hareketSonuclari.reduce((t, x) => t + Math.max(0, x.kalanSerbestKurus), 0),
    iptalDagitimSayisi: dagitimlar.filter((d) => d.durum === 'iptal').length,
  };

  return { hakedisSonuclari, hareketSonuclari, ozet };
}
