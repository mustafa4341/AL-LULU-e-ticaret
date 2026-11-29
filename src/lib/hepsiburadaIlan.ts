/**
 * Hepsiburada ilanlarını sitedeki ürünlerle buluşturma (29.11.2026, Trendyol ilanları ekranının HB karşılığı).
 *
 *  • Liste: listing API (fiyat, stok, satış/kilit durumu) + katalog servisi (ad, marka, görsel) + komisyon servisi (ilan başına oran).
 *  • Bağlama yalnız stok ortaklığı kurar; Hepsiburada fiyatına dokunulmaz (fiyat takibi kapalı başlar).
 *  • Çift ilan: aynı site ürününe düşen ikinci ilan seçilen "ana ilan" dışında 0 stoğa çekilir.
 *  • HB'ye yazan her işlem (stok 0, fiyat) ve kayıtlara yazan her işlem yalnız CANLI Hepsiburada bağlantısında yapılır:
 *    test (SIT) hesabının ilanları gerçek ürün kayıtlarına bağlanmamalı (bkz. hbYazmaKapaliNedeni).
 */
import { DogrulamaHatasi, magazaOku } from './depo';
import { hbUrunleriGuncelle, finansOku } from './finansDepo';
import { hbKatalogBilgileri, type HbUrunBilgisi } from './hepsiburadaApi';
import { hepsiburadaIlanlariniEsle, type HbIlanEslesmesi } from './kanalFiyat';
import { kodNormal } from './pazaryeri';
import { hbKomisyonlari, hbTumIlanlar, kanalStokGonder, pazaryeriApiDurumu, type HbIlani, type KanalIlani } from './pazaryeriApi';
import { envanterAyarlariGuncelle, envanterAyarlariOku } from './pazaryeriDepo';

/** Yazma işlemleri neden kapalı? (undefined = açık). Panel düğmelerinin title'ı ve sunucu tarafı kontrolü aynı metni kullanır. */
export function hbYazmaKapaliNedeni(): string | undefined {
  const d = pazaryeriApiDurumu('hepsiburada');
  if (d === 'canli') return undefined;
  if (d === 'test') return 'Hepsiburada şu an yalnız test (SIT) hesabıyla bağlı. Bu işlem canlı Hepsiburada API bilgileri gelince açılır; test ilanları gerçek ürün kayıtlarına yazılmaz.';
  return 'Bu sunucuda Hepsiburada API bağlantısı yok. Canlı API bilgileri Hepsiburada’dan gelip tanımlanınca açılır.';
}

export type HbKatalogSatiri = HbIlanEslesmesi & {
  bilgi?: HbUrunBilgisi;
  /** İlan başına komisyon oranı (%, ör. 9 = %9) */
  komisyon?: number;
};

/** Hepsiburada'daki tüm ilanlar + sitedeki karşılıkları + ad/görsel + komisyon. Ad/görsel ya da komisyon okunamazsa liste yine gelir. */
export async function hepsiburadaKatalogu(): Promise<{ satirlar: HbKatalogSatiri[]; uyarilar: string[] }> {
  const uyarilar: string[] = [];
  const [eslesme, bilgiler] = await Promise.all([
    hepsiburadaIlanlariniEsle(false),
    hbKatalogBilgileri().catch((e: unknown) => { uyarilar.push('Ürün adları ve görseller okunamadı: ' + (e instanceof Error ? e.message : 'bilinmeyen hata')); return new Map<string, HbUrunBilgisi>(); }),
  ]);
  const skular = eslesme.satirlar.map((s) => s.ilan.hbSku);
  const komisyonlar = skular.length
    ? await hbKomisyonlari(skular, AbortSignal.timeout(20_000)).catch((e: unknown) => { uyarilar.push('Komisyon oranları okunamadı: ' + (e instanceof Error ? e.message : 'bilinmeyen hata')); return new Map<string, { oranBp: number }>(); })
    : new Map<string, { oranBp: number }>();
  const satirlar: HbKatalogSatiri[] = eslesme.satirlar.map((s) => {
    const k = komisyonlar.get(s.ilan.hbSku);
    return { ...s, bilgi: bilgiler.get(s.ilan.hbSku.toLocaleUpperCase('en-US')), komisyon: k ? k.oranBp / 100 : undefined };
  });
  return { satirlar, uyarilar };
}

const kodGecerli = (kod: string) => !!kod && kod.length <= 120 && !/[,\s]/.test(kod);

async function hbIlaniBul(kod: string): Promise<HbIlani> {
  const ust = kodNormal(kod);
  const ilan = (await hbTumIlanlar(AbortSignal.timeout(30_000))).find((i) => kodNormal(i.merchantSku) === ust || kodNormal(i.hbSku) === ust);
  if (!ilan) throw new DogrulamaHatasi([`${kod} kodlu ilan Hepsiburada’daki ilanlarınız arasında yok. Listeyi yenileyin.`]);
  return ilan;
}

function yazmaKontrol() {
  const neden = hbYazmaKapaliNedeni();
  if (neden) throw new DogrulamaHatasi([neden]);
}

/** Bir Hepsiburada ilanını seçilen site ürününe elle bağlar (yalnız bağlantı; fiyat değişmez). */
export async function hepsiburadaIlaniniBagla(kod: string, urunId: string): Promise<void> {
  yazmaKontrol();
  if (!kodGecerli(kod.trim())) throw new DogrulamaHatasi(['Hepsiburada ilan kodu geçersiz.']);
  const m = await magazaOku(true);
  if (!m.urunler.some((u) => u.id === urunId)) throw new DogrulamaHatasi(['Bağlanacak site ürünü bulunamadı.']);
  const ilan = await hbIlaniBul(kod.trim());
  await envanterAyarlariGuncelle((a) => {
    const k = a.kanallar.hepsiburada;
    if (k.bekleyenStok) throw new DogrulamaHatasi(['Hepsiburada’nın önceki stok işlemi onaylanınca tekrar deneyin (birkaç dakika).']);
    const kodlar = new Set([kodNormal(ilan.merchantSku), kodNormal(ilan.hbSku)]);
    const baska = Object.entries(k.urunler).find(([id, e]) => id !== urunId && e.kod && kodlar.has(kodNormal(e.kod)));
    if (baska) throw new DogrulamaHatasi(['Bu ilan başka bir site ürününe bağlı. Önce o bağlantıyı değiştirin.']);
    const onceki = k.urunler[urunId];
    if (onceki?.kod && !kodlar.has(kodNormal(onceki.kod)) && (onceki.bildirilen ?? 0) > 0) {
      throw new DogrulamaHatasi(['Bu site ürünü başka bir Hepsiburada ilanına bağlı ve o ilanda stok var. Sayfanın üstündeki “Çift ilanlar” bölümünden “Bu ilan kalsın” deyin: eski ilanın stoğu 0 yapılıp bu ilan bağlanır.']);
    }
    k.urunler[urunId] = onceki?.kod && kodlar.has(kodNormal(onceki.kod))
      ? onceki
      : { satista: true, kod: ilan.merchantSku, fiyatTakip: false, ...(ilan.fiyat !== undefined ? { kanalFiyat: ilan.fiyat, kanalFiyatTarih: new Date().toISOString() } : {}) };
    a.eslesmeler[kodNormal(ilan.merchantSku)] = urunId;
    a.eslesmeler[kodNormal(ilan.hbSku)] = urunId;
  });
}

/** Verilen ilanların Hepsiburada stoğunu 0 yapar (stock-uploads; HB birkaç dakika içinde uygular). */
async function hbIlanStokSifirla(ilanlar: HbIlani[]) {
  if (!ilanlar.length) return;
  const harita = new Map<string, KanalIlani>(ilanlar.map((i) => [i.merchantSku, { stok: i.stok ?? 0, hbSku: i.hbSku, merchantSku: i.merchantSku }]));
  await kanalStokGonder('hepsiburada', ilanlar.map((i) => ({ urunId: '', kod: i.merchantSku, stok: 0 })), harita, AbortSignal.timeout(20_000));
}

/**
 * Çift ilan çözümü: seçilen ilan ürünün "ana ilanı" olur (depodaki adet buna gider); aynı ürüne uyan diğer ilanların
 * Hepsiburada stoğu 0 yapılır. Eski kodun eşleşmesi korunur (eski ilandan gelen siparişler yine bu ürüne düşer). Fiyata dokunulmaz.
 */
export async function hepsiburadaAnaIlaniSec(urunId: string, kod: string): Promise<{ kapatilan: string[] }> {
  yazmaKontrol();
  if (!kodGecerli(kod.trim())) throw new DogrulamaHatasi(['Hepsiburada ilan kodu geçersiz.']);
  const m = await magazaOku(true);
  if (!m.urunler.some((u) => u.id === urunId)) throw new DogrulamaHatasi(['Site ürünü bulunamadı.']);
  const { satirlar } = await hepsiburadaIlanlariniEsle(false);
  const hedef = kodNormal(kod);
  const secilen = satirlar.find((s) => kodNormal(s.ilan.merchantSku) === hedef || kodNormal(s.ilan.hbSku) === hedef);
  if (!secilen) throw new DogrulamaHatasi([`${kod} kodlu ilan Hepsiburada’daki ilanlarınız arasında yok. Listeyi yenileyin.`]);
  const digerleri = satirlar.filter((s) => s.urunId === urunId && s !== secilen).map((s) => s.ilan);
  let eskiKod: string | undefined;
  await envanterAyarlariGuncelle((a) => {
    const k = a.kanallar.hepsiburada;
    if (k.bekleyenStok) throw new DogrulamaHatasi(['Hepsiburada’nın önceki stok işlemi onaylanınca tekrar deneyin (birkaç dakika).']);
    const kodlar = new Set([kodNormal(secilen.ilan.merchantSku), kodNormal(secilen.ilan.hbSku)]);
    const baska = Object.entries(k.urunler).find(([id, e]) => id !== urunId && e.kod && kodlar.has(kodNormal(e.kod)));
    if (baska) throw new DogrulamaHatasi([`Bu ilan başka bir site ürününe (${baska[0]}) bağlı. Önce o bağlantıyı değiştirin.`]);
    const onceki = k.urunler[urunId];
    eskiKod = onceki?.kod && !kodlar.has(kodNormal(onceki.kod)) ? onceki.kod : undefined;
    // Yeni ilanın adedi ve fiyatı ayrıca okunur: eski ilana ait bildirilen/son hedef/fiyat kayıtları taşınmaz
    k.urunler[urunId] = {
      satista: onceki?.satista ?? true, kod: secilen.ilan.merchantSku, fiyatTakip: onceki?.fiyatTakip ?? false,
      ...(onceki?.ozelFiyat !== undefined ? { ozelFiyat: onceki.ozelFiyat } : {}),
    };
    a.eslesmeler[kodNormal(secilen.ilan.merchantSku)] = urunId;
    a.eslesmeler[kodNormal(secilen.ilan.hbSku)] = urunId;
    k.ciftIlanlar = (k.ciftIlanlar ?? []).filter((c) => c.urunId !== urunId);
    const kapanan = [...digerleri.map((i) => i.merchantSku), ...(eskiKod ? [eskiKod] : [])];
    k.kapatilanFazlaBarkodlar = [...new Set([...(k.kapatilanFazlaBarkodlar ?? []).filter((b) => !kodlar.has(kodNormal(b))), ...kapanan])].slice(0, 500);
  });
  const kapat = [...digerleri];
  if (eskiKod && !kapat.some((i) => kodNormal(i.merchantSku) === kodNormal(eskiKod!) || kodNormal(i.hbSku) === kodNormal(eskiKod!))) {
    const eski = satirlar.find((s) => kodNormal(s.ilan.merchantSku) === kodNormal(eskiKod!) || kodNormal(s.ilan.hbSku) === kodNormal(eskiKod!));
    if (eski) kapat.push(eski.ilan);
  }
  await hbIlanStokSifirla(kapat);
  return { kapatilan: kapat.map((i) => i.merchantSku) };
}

/** Hiçbir site ürününe bağlı olmayan (fazla/çift) bir Hepsiburada ilanının stoğunu 0 yapar ve çift ilan uyarısından düşürür. */
export async function hepsiburadaIlaniSatistanKaldir(kod: string): Promise<void> {
  yazmaKontrol();
  if (!kodGecerli(kod.trim())) throw new DogrulamaHatasi(['Hepsiburada ilan kodu geçersiz.']);
  const ilan = await hbIlaniBul(kod.trim());
  const ayar = await envanterAyarlariOku();
  const kodlar = new Set([kodNormal(ilan.merchantSku), kodNormal(ilan.hbSku)]);
  if (Object.values(ayar.kanallar.hepsiburada.urunler).some((e) => e.kod && kodlar.has(kodNormal(e.kod)))) {
    throw new DogrulamaHatasi(['Bu ilan sitedeki bir ürünün ana ilanı; stoğu depodan eşitlenir. Önce başka bir ilanı ana ilan yapın.']);
  }
  await hbIlanStokSifirla([ilan]);
  await envanterAyarlariGuncelle((a) => {
    const k = a.kanallar.hepsiburada;
    k.kapatilanFazlaBarkodlar = [...new Set([...(k.kapatilanFazlaBarkodlar ?? []), ilan.merchantSku])].slice(0, 500);
    k.ciftIlanlar = (k.ciftIlanlar ?? [])
      .map((c) => ({ ...c, barkodlar: c.barkodlar.filter((b) => !kodlar.has(kodNormal(b))) }))
      .filter((c) => c.barkodlar.length > 1);
  });
}

/** Ürünün Hepsiburada'daki mevcut fiyatını o kanal için "özel fiyat" olarak kaydeder (takip açılırsa bu fiyat korunur). */
export async function hbKanalFiyatiniKoru(urunId: string): Promise<number> {
  yazmaKontrol();
  const ayar = await envanterAyarlariOku();
  const e = ayar.kanallar.hepsiburada.urunler[urunId];
  if (!e?.kod || e.kanalFiyat === undefined || !(e.kanalFiyat > 0)) throw new DogrulamaHatasi(['Bu ürünün Hepsiburada fiyatı henüz okunmadı. Listeyi yenileyip tekrar deneyin.']);
  const fiyat = e.kanalFiyat;
  await envanterAyarlariGuncelle((a) => {
    const x = a.kanallar.hepsiburada.urunler[urunId];
    if (x) x.ozelFiyat = fiyat;
    const ilan = a.kanallar.hepsiburada.ilanlar[urunId];
    if (ilan) ilan.fiyat = fiyat;
  });
  return fiyat;
}

/**
 * Listede okunan güncel HB fiyatlarını ve ilan başına komisyon oranlarını bağlı ürünlere yazar (yalnız canlı bağlantıda).
 * Fiyat: panelde "kanaldaki fiyat" · komisyon: Finans › Hepsiburada kârlılık ve fiyat tablosundaki kâr hesabı ("elle" kategori + gerçek oran).
 * Yalnız değişen kayıtlar yazılır (her sayfa açılışında ayar sürümü artmasın).
 */
export async function hbKanalBilgileriniKaydet(satirlar: HbKatalogSatiri[]): Promise<void> {
  if (pazaryeriApiDurumu('hepsiburada') !== 'canli') return;
  const bagli = satirlar.filter((s) => s.durum === 'bagli' && s.urunId);
  if (!bagli.length) return;
  const [ayar, finans] = await Promise.all([envanterAyarlariOku(), finansOku()]);
  const urunler = ayar.kanallar.hepsiburada.urunler;
  const simdi = Date.now();
  const fiyatlar = bagli.filter((s) => {
    const e = urunler[s.urunId!];
    return s.ilan.fiyat !== undefined && s.ilan.fiyat > 0 && (!e?.kanalFiyatTarih || e.kanalFiyat !== s.ilan.fiyat || simdi - Date.parse(e.kanalFiyatTarih) > 3600_000);
  });
  const oranlar = bagli.filter((s) => s.komisyon !== undefined && finans.hbUrunler[s.urunId!]?.oranBp !== Math.round(s.komisyon * 100));
  const tarih = new Date(simdi).toISOString();
  if (fiyatlar.length) {
    await envanterAyarlariGuncelle((a) => {
      for (const s of fiyatlar) {
        const e = a.kanallar.hepsiburada.urunler[s.urunId!];
        if (e?.kod && [kodNormal(s.ilan.merchantSku), kodNormal(s.ilan.hbSku)].includes(kodNormal(e.kod))) { e.kanalFiyat = s.ilan.fiyat; e.kanalFiyatTarih = tarih; }
      }
    });
  }
  if (oranlar.length) {
    await hbUrunleriGuncelle((h) => {
      for (const s of oranlar) {
        const eski = h[s.urunId!];
        h[s.urunId!] = {
          kategori: 'elle', desi: eski?.desi ?? 3, kdv: eski?.kdv ?? 20, ...(eski?.maliyet !== undefined ? { maliyet: eski.maliyet } : {}),
          oranBp: Math.round(s.komisyon! * 100), oranKaynak: 'hepsiburada', oranTarih: tarih, ...(eski?.vadeGun !== undefined ? { vadeGun: eski.vadeGun } : {}),
        };
      }
    });
    await envanterAyarlariGuncelle((a) => { a.kanallar.hepsiburada.komisyonTarih = tarih; }).catch(() => undefined);
  }
}
