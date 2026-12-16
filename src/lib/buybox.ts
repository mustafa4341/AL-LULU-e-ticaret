/**
 * Buybox takibi ve manuel onaylı fiyat önerisi (STAB-01 §6, 07.12.2026).
 *
 * - Okuma tek yerden: Trendyol buybox-information + Hepsiburada buybox-orders (yalnız GET/okuma servisleri; fiyat yazmaz).
 * - Sonuç ürün × kanal anlık görüntüsü olarak kanal ayarına yazılır (Fiyatlandırma ekranı okur; günlük otomasyon tazeler).
 * - Öneri saf fonksiyondur ve kârı korur: lider fiyat zararsız sınırın altındaysa fiyat düşürme önerilmez; fiyatımız zaten
 *   liderden düşük/eşitse sıralama fiyat dışı etkenlere bağlıdır (kargo süresi, mağaza puanı) — düşürme önerilmez.
 *   Buybox bizdeyse ve ikinci satıcı belirgin yüksekteyse kârı artıran (yükselten) öneri verilebilir.
 * - Öneri canlıya GİTMEZ: kullanıcı Fiyatlandırma ekranında fiyatı yazıp mevcut zarar kilidiyle kaydeder/gönderir.
 */
import { envanterAyarlariGuncelle, envanterAyarlariOku } from './pazaryeriDepo';
import { magazaOku } from './depo';
import { tutarYaz } from './fiyat';
import { pazaryeriApiDurumu } from './pazaryeriApi';
import type { Kanal, KanalAyari } from './pazaryeri';
import { buyboxGecmisineYaz } from './buyboxGecmisi';
import type { HbBuybox } from './hepsiburadaIlanIslem';
import type { TyBuybox } from './trendyolApi';

export type BuyboxGoruntusu = NonNullable<KanalAyari['urunler'][string]['buybox']>;

const yuvarla = (n: number) => Math.round(n * 100) / 100;

export const tyGoruntusu = (b: TyBuybox, tarih: string): BuyboxGoruntusu => ({
  ...(b.sira !== undefined ? { sira: b.sira } : {}),
  cokSatici: b.cokSatici,
  fiyatlar: b.fiyat !== undefined && b.fiyat > 0 ? [yuvarla(b.fiyat)] : [],
  tarih,
});

export const hbGoruntusu = (b: HbBuybox, tarih: string): BuyboxGoruntusu => ({
  ...(b.sira !== undefined ? { sira: b.sira } : {}),
  ...(b.saticiSayisi !== undefined ? { saticiSayisi: b.saticiSayisi, cokSatici: b.saticiSayisi > 1 } : {}),
  fiyatlar: b.fiyatlar.slice(0, 3),
  ...(b.bizimFiyat !== undefined ? { bizimFiyat: b.bizimFiyat } : {}),
  tarih,
});

/** Okunan görüntüleri tek ayar yazımıyla kaydeder (ürün kimliği → görüntü). Bağlantısı kalkmış ürüne yazılmaz. */
export async function buyboxGoruntuleriniYaz(kanal: Kanal, kayitlar: ReadonlyMap<string, BuyboxGoruntusu>): Promise<number> {
  // Test (SIT) hesabındaki rakip fiyatları gerçek pazarı göstermez: yalnız canlı bağlantının okuması saklanır
  if (!kayitlar.size || pazaryeriApiDurumu(kanal) !== 'canli') return 0;
  let yazilan = 0;
  let gecmis = new Map<string, { goruntu: BuyboxGoruntusu; biz?: number }>();
  await envanterAyarlariGuncelle((a) => {
    yazilan = 0; gecmis = new Map();
    for (const [urunId, g] of kayitlar) {
      const e = a.kanallar[kanal].urunler[urunId];
      if (!e?.kod) continue;
      e.buybox = g;
      gecmis.set(urunId, { goruntu: g, biz: e.kanalFiyat || e.ozelFiyat });
      yazilan++;
    }
  });
  // Günlük fiyat geçmişi ek bilgidir: yazılamazsa okuma yine başarılıdır
  await buyboxGecmisineYaz(kanal, gecmis).catch(() => false);
  return yazilan;
}

export type BuyboxTazelemeSonucu = { kanal: Kanal; okunan: number; yazilan: number; hata?: string };

/**
 * Bağlı (satıştaki) ilanların buybox durumunu okuyup kaydeder. Yalnız CANLI bağlantıda: test hesabındaki rakip fiyatları gerçek
 * pazarı göstermez. Bir kanal hata verirse diğeri yine okunur.
 */
export async function buyboxTazele(kanallar: readonly Kanal[] = ['trendyol', 'hepsiburada']): Promise<BuyboxTazelemeSonucu[]> {
  const sonuc: BuyboxTazelemeSonucu[] = [];
  const tarih = new Date().toISOString();
  const ayar = await envanterAyarlariOku();
  for (const kanal of kanallar) {
    if (pazaryeriApiDurumu(kanal) !== 'canli') continue;
    try {
      const kayit = new Map<string, BuyboxGoruntusu>();
      let okunan = 0;
      if (kanal === 'trendyol') {
        const { tyBuybox } = await import('./trendyolApi');
        const bagli = Object.entries(ayar.kanallar.trendyol.urunler).filter(([, e]) => e.kod && e.satista !== false);
        const urunBarkod = new Map(bagli.map(([id, e]) => [e.kod!, id]));
        const bb = await tyBuybox([...urunBarkod.keys()]);
        okunan = bb.size;
        for (const [barkod, b] of bb) { const id = urunBarkod.get(barkod); if (id) kayit.set(id, tyGoruntusu(b, tarih)); }
      } else {
        const { hbBuybox, hepsiburadaKatalogu } = await import('./hepsiburadaIlanIslem');
        const satirlar = (await hepsiburadaKatalogu()).filter((x) => x.satista && x.durum === 'bagli' && x.urunId);
        const skuUrun = new Map(satirlar.map((x) => [x.hbSku, x.urunId!]));
        const bb = await hbBuybox([...skuUrun.keys()], (await magazaOku()).site.ad);
        okunan = bb.size;
        for (const [sku, b] of bb) { const id = skuUrun.get(sku); if (id) kayit.set(id, hbGoruntusu(b, tarih)); }
      }
      sonuc.push({ kanal, okunan, yazilan: await buyboxGoruntuleriniYaz(kanal, kayit) });
    } catch (e) {
      sonuc.push({ kanal, okunan: 0, yazilan: 0, hata: e instanceof Error ? e.message.slice(0, 300) : 'Buybox okunamadı.' });
    }
  }
  return sonuc;
}

/* ---------------- Öneri (saf) ---------------- */

export type BuyboxOnerisi = {
  durum: 'veri-yok' | 'tek-satici' | 'bizde' | 'bizde-artir' | 'rekabet' | 'zarar-siniri' | 'fiyat-disi';
  /** Kısa açıklama (Fiyatlandırma ekranında gösterilir) */
  not: string;
  liderTL?: number;
  /** Önerilen fiyat (TL). Yoksa fiyat değişikliği önerilmez. */
  oneriTL?: number;
  /** Önerilen fiyattaki net kâr (kuruş) ve marj */
  oneriKar?: number;
  oneriMarj?: number;
  /** Önerilen fiyat hedef kâr fiyatının altında mı */
  hedefAlti?: boolean;
};

export type BuyboxOneriGirdisi = {
  goruntu?: BuyboxGoruntusu;
  /** Bizim kanaldaki satış fiyatımız (TL) — kampanyalı müşteri fiyatı değil */
  bizimTL?: number;
  /** Bu fiyattaki kâr (kuruş) — ortak fiyat motoru (urunKanalHesabi) */
  karHesapla: (tl: number) => { netKar?: number; marj?: number };
  /** Zararsız güvenli alt sınır ve hedef kâr fiyatı (kuruş) */
  guvenliAltKurus?: number;
  hedefKurus?: number;
  /** Liderin altına inilecek adım (TL); varsayılan 1 TL */
  adimTL?: number;
  /** Buybox bizdeyken yükseltme önerisi için ikinci fiyatla en az bu oran (varsayılan %2) boşluk */
  artisEsigi?: number;
};

const tlYaz = (n: number) => tutarYaz(n) + ' TL';

/** Buybox görüntüsünden kârı koruyan fiyat önerisi. Fiyat robotu değildir; sonuç yalnız gösterilir. */
export function buyboxOnerisi(g: BuyboxOneriGirdisi): BuyboxOnerisi {
  const b = g.goruntu;
  const adim = g.adimTL ?? 1;
  if (!b) return { durum: 'veri-yok', not: 'Buybox henüz okunmadı.' };
  const lider = b.fiyatlar[0];
  // Tek satıcılı ilanda kanal mağaza adını/sırasını döndürmeyebilir (HB canlı yanıtı, 07.12.2026): sıra beklenmez
  if (b.cokSatici === false || b.saticiSayisi === 1) {
    return { durum: 'tek-satici', not: 'Bu ilanda tek satıcı görünüyor: fiyatı rekabet değil hedef kâr belirler.', ...(lider !== undefined ? { liderTL: lider } : {}) };
  }
  if (b.sira === undefined) return { durum: 'veri-yok', not: 'Kanal bu ilanda sıramızı bildirmedi (listede mağazamız görünmüyor).', ...(lider !== undefined ? { liderTL: lider } : {}) };
  /*
   * Buybox satıcıların MÜŞTERİYE GÖRÜNEN fiyatıyla yarışır (HB canlıda: liste 1.199 TL, buybox'taki fiyatımız 1.083,90 TL —
   * kampanya indirimi). Karşılaştırma buybox fiyatlarıyla yapılır; kutuya yazılacak liste fiyatı aynı indirim oranıyla çevrilir.
   * Kâr, müşterinin ödediği (indirimli) fiyattan hesaplanır: indirimi kanal karşılıyorsa gerçek kâr daha yüksektir (temkinli).
   */
  const bizimBB = b.bizimFiyat ?? g.bizimTL;
  const kampanyali = b.bizimFiyat !== undefined && g.bizimTL !== undefined && Math.abs(g.bizimTL - b.bizimFiyat) >= 0.5;
  const oran = kampanyali ? g.bizimTL! / b.bizimFiyat! : 1;
  const listeye = (bb: number) => yuvarla(bb * oran);
  const kampanyaNotu = kampanyali ? ` Buybox’ta görünen fiyatınız ${tlYaz(b.bizimFiyat!)} (liste ${tlYaz(g.bizimTL!)}, kampanya indirimi): öneri liste fiyatına çevrildi, kâr indirimli fiyattan hesaplandı.` : '';
  const kontrol = (bbTL: number) => {
    const h = g.karHesapla(bbTL);
    const kurus = Math.round(bbTL * 100);
    const zararli = h.netKar === undefined || h.netKar <= 0 || (g.guvenliAltKurus !== undefined && kurus < g.guvenliAltKurus);
    return { ...h, zararli, hedefAlti: g.hedefKurus !== undefined && kurus < g.hedefKurus };
  };
  if (b.sira === 1) {
    const ikinci = b.fiyatlar[1];
    if (ikinci !== undefined && bizimBB !== undefined && ikinci - adim > bizimBB * (1 + (g.artisEsigi ?? 0.02))) {
      const aday = yuvarla(ikinci - adim);
      const k = kontrol(aday);
      return {
        durum: 'bizde-artir', liderTL: lider, oneriTL: listeye(aday), oneriKar: k.netKar, oneriMarj: k.marj, hedefAlti: k.hedefAlti,
        not: `Buybox sizde; ikinci satıcı ${tlYaz(ikinci)}. Fiyatı ${tlYaz(listeye(aday))}’ye kadar artırmak kârı yükseltebilir (sıralama kargo süresi ve puana da bağlı).${kampanyaNotu}`,
      };
    }
    return { durum: 'bizde', liderTL: lider, not: 'Buybox sizde. Fiyat düşürmeye gerek yok.' };
  }
  if (lider === undefined) return { durum: 'veri-yok', not: `${b.sira}. sıradasınız; lider fiyat bildirilmedi.` };
  if (bizimBB !== undefined && bizimBB <= lider) {
    return { durum: 'fiyat-disi', liderTL: lider, not: `Fiyatınız lider fiyattan (${tlYaz(lider)}) yüksek değil; sıra kargo süresi / mağaza puanı gibi fiyat dışı etkenlere bağlı. Fiyat düşürmek çözmeyebilir.` };
  }
  const aday = yuvarla(lider - adim);
  const k = kontrol(aday);
  if (k.zararli) {
    return {
      durum: 'zarar-siniri', liderTL: lider,
      not: `Lider ${tlYaz(lider)}: bu fiyata inmek zarar ettirir${g.guvenliAltKurus !== undefined ? ` (zararsız en düşük ${tlYaz(g.guvenliAltKurus / 100)})` : ''}. Fiyatı korumanız önerilir.${kampanyaNotu}`,
    };
  }
  return {
    durum: 'rekabet', liderTL: lider, oneriTL: listeye(aday), oneriKar: k.netKar, oneriMarj: k.marj, hedefAlti: k.hedefAlti,
    not: `${b.sira}. sıradasınız; lider ${tlYaz(lider)}. ${tlYaz(listeye(aday))} ile buybox’a aday olursunuz${k.hedefAlti ? ' (hedef kârın altında)' : ''}.${kampanyaNotu}`,
  };
}

export type BuyboxSecenekKodu = 'koru' | 'lider' | 'hedef' | 'min-karli' | 'basabas';
export type BuyboxSecenegi = {
  kod: BuyboxSecenekKodu;
  ad: string;
  altBaslik: string;
  aciklama: string;
  /** Müşterinin gördüğü satış fiyatı (TL) */
  fiyatTL?: number;
  /** Panel fiyat kutusuna yazılacak liste fiyatı (kampanya varsa çevrilmiş, TL) */
  listeTL?: number;
  netKar?: number;
  marj?: number;
  /** Mevcut fiyata göre fark (TL ve oran) */
  fiyatFarkiTL?: number;
  fiyatFarkiOran?: number;
  /** Mevcut kâra göre fark (kuruş) */
  karFarki?: number;
  ton: 'yesil' | 'mavi' | 'turuncu' | 'kirmizi' | 'gri';
  uygulanabilir: boolean;
  uyari?: string;
};
export type BuyboxSecenekGirdisi = BuyboxOneriGirdisi & {
  /** Minimum kabul edilebilir kârlı fiyat (kuruş, örn. %5 marj — başabaştan ayrı) */
  minKarliKurus?: number;
  /** Hedef marj (0..1, etiket için) */
  hedefMarj?: number;
  /** Minimum kabul edilebilir marj (0..1, etiket için) */
  minMarj?: number;
};

/**
 * Buybox karar simülasyonu (Paket A, 15.12.2026):
 * 1) Mevcut fiyatı koru · 2) Lider fiyatına yaklaş · 3) Hedef kârı koru · 4) Minimum kârlı fiyat + Başabaş (%0 kâr) ayrı ayrı.
 * Yalnız hesaplar ve gösterir; hiçbir fiyat göndermez veya kaydetmez.
 */
export function buyboxSecenekleri(g: BuyboxSecenekGirdisi): { secenekler: BuyboxSecenegi[]; uyari: string } {
  const b = g.goruntu;
  const lider = b?.fiyatlar[0];
  const ikinci = b?.fiyatlar[1];
  const bizimBB = b?.bizimFiyat ?? g.bizimTL;
  const kampanyali = b?.bizimFiyat !== undefined && g.bizimTL !== undefined && Math.abs(g.bizimTL - b.bizimFiyat) >= 0.5;
  const oran = kampanyali ? g.bizimTL! / b!.bizimFiyat! : 1;
  const listeye = (bb: number) => yuvarla(bb * oran);
  const mevcutHesap = bizimBB !== undefined ? g.karHesapla(bizimBB) : undefined;
  const mevcutKar = mevcutHesap?.netKar;
  const bazTL = g.bizimTL ?? bizimBB;
  const hedefYuzde = g.hedefMarj !== undefined ? `%${(g.hedefMarj * 100).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}` : 'hedef';
  const minYuzde = g.minMarj !== undefined ? `%${(g.minMarj * 100).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}` : 'minimum';

  const olc = (
    kod: BuyboxSecenekKodu, ad: string, altBaslik: string, aciklama: string,
    bbTL: number | undefined, ek: { uygulanabilir?: boolean; uyari?: string; dogrudanListe?: boolean } = {},
  ): BuyboxSecenegi => {
    if (bbTL === undefined || bbTL <= 0) {
      return { kod, ad, altBaslik, aciklama, ton: 'gri', uygulanabilir: false, uyari: ek.uyari };
    }
    const h = g.karHesapla(bbTL);
    const listeTL = ek.dogrudanListe ? yuvarla(bbTL) : listeye(bbTL);
    const kurus = Math.round(bbTL * 100);
    const zarar = h.netKar !== undefined && (h.netKar < 0 || (kod !== 'basabas' && g.guvenliAltKurus !== undefined && kurus < g.guvenliAltKurus));
    const hedefAlti = h.netKar !== undefined && !zarar && g.hedefKurus !== undefined && kurus < g.hedefKurus;
    const fiyatFarkiTL = bazTL !== undefined ? yuvarla(listeTL - bazTL) : undefined;
    const fiyatFarkiOran = bazTL && bazTL > 0 && fiyatFarkiTL !== undefined ? fiyatFarkiTL / bazTL : undefined;
    const karFarki = h.netKar !== undefined && mevcutKar !== undefined ? h.netKar - mevcutKar : undefined;
    const ton: BuyboxSecenegi['ton'] = h.netKar === undefined ? 'gri'
      : zarar ? 'kirmizi'
        : kod === 'basabas' ? 'turuncu'
          : hedefAlti ? 'turuncu'
            : kod === 'lider' ? 'mavi' : 'yesil';
    const uyari = ek.uyari ?? (zarar && kod !== 'basabas' ? 'Bu fiyatta satış zarar ettirir; fiyat düşürmek önerilmez.' : undefined);
    return {
      kod, ad, altBaslik, aciklama, fiyatTL: yuvarla(bbTL), listeTL,
      netKar: h.netKar, marj: h.marj, fiyatFarkiTL, fiyatFarkiOran, karFarki,
      ton, uygulanabilir: ek.uygulanabilir ?? true, uyari,
    };
  };

  // 1) Mevcut fiyatı koru
  const koru = olc(
    'koru', 'Mevcut fiyatı koru', 'Değişiklik yok',
    b?.sira === 1 ? 'Buybox sizde; mevcut kâr ve fiyat korunur.' : 'Fiyat kırılmaz; mevcut birim kâr korunur.',
    bizimBB, { dogrudanListe: !kampanyali },
  );

  // 2) Lider fiyatına yaklaş (zorunlu -1 TL kırımı değil; liderle eşitle veya biz lidersek 2. satıcıya yaklaş)
  const sizde = b?.sira === 1 || b?.cokSatici === false || b?.saticiSayisi === 1;
  let liderSecenegi: BuyboxSecenegi;
  if (!b || lider === undefined) {
    liderSecenegi = olc('lider', 'Lider fiyatına yaklaş', 'Veri bekleniyor', 'Lider fiyat okunmadığı için hesaplanamadı.', undefined);
  } else if (sizde && ikinci !== undefined && bizimBB !== undefined && ikinci - 1 > bizimBB) {
    liderSecenegi = olc('lider', '2. satıcıya yaklaş', `2. satıcı ${tlYaz(ikinci)}`, 'Buybox sizdeyken kârı artırma payı (sıralama kargo ve puana da bağlı).', yuvarla(ikinci - 1));
  } else if (sizde) {
    liderSecenegi = olc('lider', 'Lider fiyatına yaklaş', 'Buybox sizde', 'Lider zaten sizsiniz; fiyat düşürmeye gerek yok.', bizimBB, { uygulanabilir: false });
  } else if (bizimBB !== undefined && bizimBB <= lider) {
    liderSecenegi = olc('lider', 'Lider fiyatına yaklaş', `Lider ${tlYaz(lider)}`, 'Fiyatınız liderden yüksek değil; sıra kargo süresi ve mağaza puanına bağlı.', lider, { uygulanabilir: false, uyari: 'Daha düşük fiyat tek başına Buybox kazandırmayabilir.' });
  } else {
    liderSecenegi = olc('lider', 'Lider fiyatına yaklaş', `Lider ${tlYaz(lider)}`, 'Lider fiyatla eşitlenme senaryosu (otomatik fiyat düşürme kapalı).', lider);
  }

  // 3) Hedef kârı koru
  const hedefTL = g.hedefKurus !== undefined ? yuvarla(g.hedefKurus / 100) : undefined;
  const hedef = olc(
    'hedef', 'Hedef kârı koru', `${hedefYuzde} hedef marj`,
    hedefTL !== undefined ? `Panel hedef marjını (${hedefYuzde}) sağlayan en düşük güvenli fiyat.` : 'Alış maliyeti veya komisyon eksik olduğu için hesaplanamadı.',
    hedefTL,
  );

  // 4A) Minimum kabul edilebilir kârlı fiyat (başabaştan AÇIKÇA ayrı)
  const minTL = g.minKarliKurus !== undefined ? yuvarla(g.minKarliKurus / 100) : undefined;
  const minKarli = olc(
    'min-karli', 'Minimum kârlı fiyat', `${minYuzde} alt kâr marjı`,
    minTL !== undefined ? `Başabaşın üstünde, en az ${minYuzde} marj bırakan alt sınır.` : 'Maliyet veya komisyon eksik.',
    minTL,
  );

  // 4B) Başabaş fiyatı (%0 kâr — kesinlikle minimum kârlı fiyatla karıştırılmaz)
  const basaBasTL = g.guvenliAltKurus !== undefined ? yuvarla(g.guvenliAltKurus / 100) : undefined;
  const basaBas = olc(
    'basabas', 'Başabaş fiyatı', '%0 kâr · zararsız sınır',
    basaBasTL !== undefined ? 'Satışta kâr ve zarar sıfır noktası. Bu tutarın altı doğrudan zarar eder.' : 'Maliyet veya komisyon eksik.',
    basaBasTL, { uyari: basaBasTL !== undefined ? 'Başabaş kâr bırakmaz; rekabet tabanı olarak izleyin, minimum kârlı fiyatla karıştırmayın.' : undefined },
  );

  return {
    secenekler: [koru, liderSecenegi, hedef, minKarli, basaBas],
    uyari: 'Daha düşük fiyat Buybox kazanmayı garanti etmez; kargo süresi, teslimat hızı ve mağaza puanı da sıralamayı belirler. Otomatik fiyat düşürme kapalıdır.',
  };
}
