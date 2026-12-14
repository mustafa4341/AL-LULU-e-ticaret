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
