/**
 * Pazaryeri fiyatları ve Trendyol ilanlarını site ürünlerine bağlama.
 *
 * Kural (mağaza sahibinin isteği, 24.11.2026):
 *  • Eşleştirme (bağlama) yalnız ilanı ürüne bağlar; kanaldaki fiyata DOKUNMAZ. Stok ise ortaktır ve her zaman eşitlenir.
 *  • Kanal fiyatı farklı olabilir: ürüne özel fiyat › kanal kuralı (%/TL) › sitedeki son fiyat (bkz. kanalHedefFiyati).
 *  • Fiyat kanala yalnız iki yoldan gider: panelde "Fiyatı gönder" düğmesi (seçilen ürünler) ya da
 *    ürünün "otomatik fiyat takibi" açıksa zamanlayıcı (5 dk). Takip kapalı ürünün fiyatı kendiliğinden değişmez.
 *
 * Akış: ilanların kanaldaki güncel fiyatı okunur → hedeften farklı olanlar gönderilir → gönderilen fiyat ve zamanı kaydedilir.
 * Aynı fiyat 30 dakika içinde yeniden gönderilmez (Trendyol aynı isteği 15 dk reddeder).
 */
import { magazaOku } from './depo';
import { KANALLAR, KANAL_LISTESI, kanalHedefFiyati, kodNormal, type Kanal, type KanalAyari } from './pazaryeri';
import { PazaryeriApiHatasi, hbTumIlanlar, kanalFiyatGonder, kanalFiyatSonucu, kanalStokOku, pazaryeriApiDurumu, trendyolTumIlanlar, type FiyatKalemi, type HbIlani } from './pazaryeriApi';
import { envanterAyarlariGuncelle, envanterAyarlariOku } from './pazaryeriDepo';
import { finansOku } from './finansDepo';
import { hbKategori, hedefFiyat, kategoriOnerisi } from './hepsiburadaTarife';
import { urunGtin } from './urunKimlik';

const TEKRAR_BEKLE_MS = 30 * 60_000;
/** Otomatik çalışmada kanal fiyatının yarısından fazla düşüş gönderilmez (sitede yazım hatası olabilir); panelden onaylanır. */
const OTOMATIK_EN_COK_DUSUS = 0.5;

export type FiyatGuvenlikKontrolGirdisi = {
  hedefTL: number;
  mevcutTL?: number;
  maliyetKurus?: number;
  basaBasKurus?: number;
};

export type FiyatGuvenlikKontrolSonucu = {
  riskli: boolean;
  tur?: 'maliyet-alti' | 'basabas-alti' | 'buyuk-dusus';
  mesaj?: string;
};

/** Zararına / başabaş altı veya >%50 düşen fiyatları tespit eder; açık onay olmadan pazaryerine gönderilmesini önler. */
export function fiyatGuvenlikKontrolu(g: FiyatGuvenlikKontrolGirdisi): FiyatGuvenlikKontrolSonucu {
  const hedefKurus = Math.round(g.hedefTL * 100);
  if (g.maliyetKurus !== undefined && g.maliyetKurus > 0 && hedefKurus < g.maliyetKurus) {
    return { riskli: true, tur: 'maliyet-alti', mesaj: 'alış maliyetinin altında' };
  }
  if (g.basaBasKurus !== undefined && g.basaBasKurus > 0 && hedefKurus < g.basaBasKurus) {
    return { riskli: true, tur: 'basabas-alti', mesaj: 'zararsız alt sınırın (başabaş) altında' };
  }
  if (g.mevcutTL !== undefined && g.mevcutTL > 0 && g.hedefTL < g.mevcutTL * (1 - OTOMATIK_EN_COK_DUSUS)) {
    return { riskli: true, tur: 'buyuk-dusus', mesaj: 'büyük düşüş (>%50)' };
  }
  return { riskli: false };
}

export type FiyatFarki = { urunId: string; ad: string; kod: string; kanalda?: number; site: number; neden?: string };
export type KanalFiyatSonucu = {
  kanal: Kanal;
  gonderilen: FiyatFarki[];
  /** Büyük düşüş veya zararına fiyat: onaysız gönderilmedi */
  onayBekleyen: FiyatFarki[];
  ayni: number;
  /** Az önce gönderildi, kanalın uygulaması bekleniyor */
  bekleyen: number;
  /** Bağlı ama kanalda bulunamayan ilan kodları */
  bulunamayan: string[];
  /** Kanalın reddettiği önceki fiyat gönderimleri (Trendyol toplu istek sonucu) */
  reddedilen: { ad: string; kod: string; sebep: string }[];
  hata?: string;
};
export type FiyatSecenegi = {
  /** Zamanlayıcı: yalnız otomatik fiyat takibi açık ürünler, büyük düşüş onaya kalır */
  otomatik?: boolean;
  /** Panelden zararına / büyük indirimli fiyat bilerek onaylandıysa true */
  zararinaOnay?: boolean;
  kanallar?: Kanal[];
  /** Panel düğmesi: yalnız bu ürünler (takip açık olmasa da) */
  urunIdler?: string[];
};

const bagliKanallar = () => KANAL_LISTESI.filter((k) => ['canli', 'test'].includes(pazaryeriApiDurumu(k)));
const yakin = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 0.005;

/** Kanal fiyat gönderimini kabul ettikten sonra ilan listesi birkaç dakika eski fiyatı döndürebilir; bu süre boyunca onaylı fiyat korunur. */
const ONAY_KORUMA_MS = 20 * 60_000;
type KanalUrunKaydi = KanalAyari['urunler'][string];

/**
 * Kanaldan okunan güncel satış fiyatını ürün kaydına yazar ("Trendyol'da / HB'de şu an").
 * Az önce gönderilip kanalın onayladığı fiyat 20 dk boyunca eski okumayla ezilmez (Trendyol ilan listesi gecikmeli tazelenir).
 */
export function kanalFiyatiniYaz(e: KanalUrunKaydi, fiyat: number | undefined, tarih: string): void {
  if (fiyat === undefined || !(fiyat > 0)) return;
  const onay = Date.parse(e.fiyatOnay ?? '');
  if (e.fiyat !== undefined && !yakin(fiyat, e.fiyat) && Number.isFinite(onay) && Date.parse(tarih) - onay < ONAY_KORUMA_MS) return;
  e.kanalFiyat = fiyat;
  e.kanalFiyatTarih = tarih;
}

async function kanalFiyatlariniEsitle(kanal: Kanal, s: FiyatSecenegi, simdi: number): Promise<KanalFiyatSonucu> {
  const sonuc: KanalFiyatSonucu = { kanal, gonderilen: [], onayBekleyen: [], ayni: 0, bekleyen: 0, bulunamayan: [], reddedilen: [] };
  const otomatik = !!s.otomatik;
  const [ayar, magaza, finans] = await Promise.all([
    envanterAyarlariOku(), magazaOku(true),
    finansOku().catch(() => undefined),
  ]);
  const maliyetler = finans?.hbUrunler ?? {};
  await fiyatSonuclariniOku(kanal, ayar.kanallar[kanal], new Map(magaza.urunler.map((u) => [u.id, `${u.marka} ${u.kisaAd}`])), sonuc);
  const k = ayar.kanallar[kanal];
  const urunler = new Map(magaza.urunler.map((u) => [u.id, u]));
  const secili = s.urunIdler ? new Set(s.urunIdler) : undefined;
  const bagli = Object.entries(k.urunler).filter(([id, e]) => e.kod && e.satista !== false && urunler.has(id)
    && (secili ? secili.has(id) : e.fiyatTakip === true));
  if (!bagli.length) return sonuc;
  const sinyal = AbortSignal.timeout(30_000);
  const ilanlar = await kanalStokOku(kanal, bagli.map(([, e]) => e.kod!), sinyal);
  const gonder: (FiyatKalemi & FiyatFarki)[] = [];
  const okunan = new Map<string, number>();
  for (const [urunId, e] of bagli) {
    const u = urunler.get(urunId)!;
    const hedef = kanalHedefFiyati(u, k, simdi).hedef;
    const ilan = ilanlar.get(e.kod!);
    if (!ilan) { sonuc.bulunamayan.push(e.kod!); continue; }
    if (ilan.fiyat !== undefined && ilan.fiyat > 0) okunan.set(urunId, ilan.fiyat);
    // Trendyol'da üstü çizili (liste) fiyat da satış fiyatına eşitlenir: başka kanalın indirimi esas alınamaz.
    const listeFarkli = kanal === 'trendyol' && ilan.listeFiyati !== undefined && !yakin(ilan.listeFiyati, hedef);
    if (yakin(ilan.fiyat, hedef) && !listeFarkli) { sonuc.ayni++; continue; }
    if (yakin(e.fiyat, hedef) && e.fiyatTarih && simdi - Date.parse(e.fiyatTarih) < TEKRAR_BEKLE_MS) { sonuc.bekleyen++; continue; }
    if (!(hedef > 0)) continue;
    const fark: FiyatFarki = { urunId, ad: `${u.marka} ${u.kisaAd}`, kod: e.kod!, kanalda: ilan.fiyat, site: hedef };
    const hbBilgi = maliyetler[urunId];
    const maliyet = hbBilgi?.maliyet;
    let basaBasKurus: number | undefined;
    if (maliyet !== undefined) {
      const urunKdv = k.ilanlar[urunId]?.kdv ?? hbBilgi?.kdv ?? 20;
      const desi = hbBilgi?.desi ?? k.ilanlar[urunId]?.desi ?? 3;
      const kargoFirmasi = finans?.hbAyar.kargoFirmasi || (kanal === 'trendyol' ? 'aras' : '');
      if (kanal === 'trendyol' && e.komisyonBp !== undefined && kargoFirmasi) {
        basaBasKurus = hedefFiyat({ oranBp: e.komisyonBp, komisyonKdvDahil: true, urunKdv, desi, kargoFirmasi, islemBedeli: 0, hizmetBedeli: 0, stopajBp: 100, maliyet }, 0);
      } else if (kanal === 'hepsiburada' && kargoFirmasi) {
        const hbOran = hbBilgi ? (hbBilgi.kategori === 'elle' ? hbBilgi.oranBp : hbKategori(hbBilgi.kategori)?.oranBp) : hbKategori(kategoriOnerisi(u.kategoriler))?.oranBp;
        if (hbOran !== undefined) {
          basaBasKurus = hedefFiyat({
            oranBp: hbOran, komisyonKdvDahil: false, urunKdv, desi, kargoFirmasi,
            islemBedeli: finans?.hbAyar.islemBedeli ?? 0, hizmetBedeli: finans?.hbAyar.hizmetBedeli ?? 0, stopajBp: finans?.hbAyar.stopajBp ?? 100, maliyet,
          }, 0);
        }
      }
    }
    const kontrol = fiyatGuvenlikKontrolu({ hedefTL: hedef, mevcutTL: ilan.fiyat, maliyetKurus: maliyet, basaBasKurus });
    if (kontrol.riskli && (otomatik || !s.zararinaOnay)) {
      sonuc.onayBekleyen.push({ ...fark, neden: kontrol.mesaj });
      continue;
    }
    gonder.push({ ...fark, fiyat: hedef });
  }
  const istekId = gonder.length ? await kanalFiyatGonder(kanal, gonder, ilanlar, sinyal) : undefined;
  const tarih = new Date(simdi).toISOString();
  if (gonder.length || okunan.size) {
    await envanterAyarlariGuncelle((a) => {
      const kanalAyari = a.kanallar[kanal];
      for (const [urunId, fiyat] of okunan) {
        const e = kanalAyari.urunler[urunId];
        if (e) kanalFiyatiniYaz(e, fiyat, tarih);
      }
      for (const g of gonder) {
        const e = kanalAyari.urunler[g.urunId];
        if (e?.kod === g.kod) { e.fiyat = g.fiyat; e.fiyatTarih = tarih; e.fiyatIstek = istekId; e.fiyatHata = undefined; e.fiyatOnay = undefined; }
        const ilan = kanalAyari.ilanlar[g.urunId];
        if (ilan?.barkod === g.kod) { ilan.sonFiyat = g.fiyat; ilan.sonFiyatTarih = tarih; }
      }
    });
  }
  sonuc.gonderilen = gonder.map(({ urunId, ad, kod, kanalda, site }) => ({ urunId, ad, kod, kanalda, site }));
  return sonuc;
}

/**
 * Önceki fiyat gönderimlerinin sonucunu okur (en fazla 3 farklı istek). Reddedilenler ürün kaydına "fiyatHata" olarak yazılır
 * ve panelde/otomatik iş günlüğünde görünür; eskiden ret sessizce yutulup 30 dakikada bir aynı fiyat yeniden deneniyordu.
 */
async function fiyatSonuclariniOku(kanal: Kanal, k: { urunler: Record<string, { kod?: string; fiyatIstek?: string; fiyatTarih?: string }> }, adlar: Map<string, string>, sonuc: KanalFiyatSonucu, zamanAsimi = 8000) {
  const simdi = Date.now();
  // Trendyol/HB toplu isteği çoğu zaman birkaç saniyede biter; 20 sn sonra sorulur (eskiden 1 dk bekleniyordu).
  const istekler = [...new Set(Object.values(k.urunler)
    .filter((e) => e.fiyatIstek && e.fiyatTarih && simdi - Date.parse(e.fiyatTarih) > 20_000)
    .map((e) => e.fiyatIstek!))].slice(0, 3);
  if (!istekler.length) return;
  const sonuclar = await Promise.all(istekler.map((id) =>
    kanalFiyatSonucu(kanal, id, AbortSignal.timeout(zamanAsimi)).then((r) => [id, r] as const, () => undefined)));
  const biten = sonuclar.filter((x): x is NonNullable<typeof x> => !!x && !x[1].bekliyor);
  if (!biten.length) return;
  await envanterAyarlariGuncelle((a) => {
    const tarih = new Date().toISOString();
    for (const [id, r] of biten) {
      for (const [urunId, e] of Object.entries(a.kanallar[kanal].urunler)) {
        if (e.fiyatIstek !== id) continue;
        const red = r.reddedilen.find((x) => x.kod === e.kod);
        e.fiyatIstek = undefined;
        e.fiyatHata = red?.sebep;
        if (red) sonuc.reddedilen.push({ ad: adlar.get(urunId) ?? urunId, kod: red.kod, sebep: red.sebep });
        else if (e.fiyat !== undefined && e.fiyat > 0) {
          // Kanal gönderilen fiyatı kabul etti: panelde "kanalda şu an" artık bu fiyattır (ilan listesi birkaç dk gecikebilir).
          e.fiyatOnay = tarih;
          e.kanalFiyat = e.fiyat;
          e.kanalFiyatTarih = tarih;
        }
      }
    }
  });
}

/**
 * Panel açılışı / "Kanallardan fiyatları çek" düğmesi: bekleyen fiyat gönderimlerinin sonucunu okur ve
 * (tamOku ise) bağlı tüm ilanların kanaldaki güncel fiyatını kaydeder. Yalnız canlı bağlantıda kanal fiyatı yazılır
 * (test/SIT hesabındaki fiyat gerçek mağazanın fiyatı değildir). Hata fırlatmaz; okunamayan kanalı mesajla döner.
 */
export async function kanalFiyatlariniYenile(secenek: { kanallar?: Kanal[]; tamOku?: boolean; zamanAsimi?: number } = {}): Promise<{ kanal: Kanal; okunan: number; reddedilen: KanalFiyatSonucu['reddedilen']; hata?: string }[]> {
  const kanallar = (secenek.kanallar ?? KANAL_LISTESI).filter((k) => bagliKanallar().includes(k));
  const zamanAsimi = secenek.zamanAsimi ?? 15_000;
  return Promise.all(kanallar.map(async (kanal) => {
    const bos: KanalFiyatSonucu = { kanal, gonderilen: [], onayBekleyen: [], ayni: 0, bekleyen: 0, bulunamayan: [], reddedilen: [] };
    try {
      const [ayar, magaza] = await Promise.all([envanterAyarlariOku(), magazaOku()]);
      const adlar = new Map(magaza.urunler.map((u) => [u.id, `${u.marka} ${u.kisaAd}`]));
      await fiyatSonuclariniOku(kanal, ayar.kanallar[kanal], adlar, bos, Math.min(8000, zamanAsimi));
      if (!secenek.tamOku || pazaryeriApiDurumu(kanal) !== 'canli') return { kanal, okunan: 0, reddedilen: bos.reddedilen };
      const bagli = Object.entries(ayar.kanallar[kanal].urunler).filter(([, e]) => e.kod && e.satista !== false);
      if (!bagli.length) return { kanal, okunan: 0, reddedilen: bos.reddedilen };
      const ilanlar = await kanalStokOku(kanal, bagli.map(([, e]) => e.kod!), AbortSignal.timeout(zamanAsimi));
      let okunan = 0;
      await envanterAyarlariGuncelle((a) => {
        okunan = 0;
        const tarih = new Date().toISOString();
        for (const e of Object.values(a.kanallar[kanal].urunler)) {
          const ilan = e.kod ? ilanlar.get(e.kod) : undefined;
          if (!ilan?.fiyat) continue;
          kanalFiyatiniYaz(e, ilan.fiyat, tarih);
          okunan++;
        }
      });
      return { kanal, okunan, reddedilen: bos.reddedilen };
    } catch (e) {
      return { kanal, okunan: 0, reddedilen: bos.reddedilen, hata: e instanceof PazaryeriApiHatasi ? e.message : e instanceof Error ? e.message.slice(0, 200) : 'Kanal fiyatları okunamadı.' };
    }
  }));
}

/** Bağlı kanallarda seçilen (ya da takipteki) ürünlerin fiyatını hedef fiyatla eşitler. Bir kanalın hatası diğerini durdurmaz. */
export async function pazaryeriFiyatlariEsitle(secenek: FiyatSecenegi = {}): Promise<KanalFiyatSonucu[]> {
  const simdi = Date.now();
  const kanallar = (secenek.kanallar ?? KANAL_LISTESI).filter((k) => bagliKanallar().includes(k));
  return Promise.all(kanallar.map((kanal) => kanalFiyatlariniEsitle(kanal, secenek, simdi).catch((e) => ({
    kanal, gonderilen: [], onayBekleyen: [], ayni: 0, bekleyen: 0, bulunamayan: [], reddedilen: [],
    hata: e instanceof PazaryeriApiHatasi ? e.message : e instanceof Error ? e.message.slice(0, 200) : 'Fiyatlar gönderilemedi.',
  }))));
}

/** Kısa Türkçe özet (panel mesajı ve otomatik iş günlüğü için) */
export function fiyatOzeti(sonuclar: KanalFiyatSonucu[]): string[] {
  const para = (n?: number) => n === undefined ? '—' : new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 }).format(n) + ' TL';
  const satir: string[] = [];
  for (const s of sonuclar) {
    const ad = KANALLAR[s.kanal];
    if (s.hata) { satir.push(`${ad} fiyat: ${s.hata}`); continue; }
    const degisim = (g: FiyatFarki) => yakin(g.kanalda, g.site) ? `${g.ad} üstü çizili fiyat kaldırıldı` : `${g.ad} ${para(g.kanalda)} → ${para(g.site)}`;
    if (s.gonderilen.length) satir.push(`${ad}: ${s.gonderilen.length} ürünün fiyatı gönderildi (${s.gonderilen.slice(0, 3).map(degisim).join('; ')}${s.gonderilen.length > 3 ? '…' : ''})`);
    if (s.onayBekleyen.length) satir.push(`${ad}: ${s.onayBekleyen.length} üründe fiyat otomatik gönderilmedi (${s.onayBekleyen.slice(0, 3).map((g) => `${g.ad}: ${g.neden ?? 'onay gerekli'}`).join('; ')}). Kontrol edip Satış kanalları › Ürün eşleştirme'de “Fiyatı şimdi gönder” düğmesine basın.`);
    if (s.reddedilen.length) satir.push(`${ad} ${s.reddedilen.length} ürünün fiyatını kabul etmedi (${s.reddedilen.slice(0, 3).map((r) => `${r.ad}: ${r.sebep}`).join('; ')}).`);
    if (s.bulunamayan.length) satir.push(`${ad}: ${s.bulunamayan.length} bağlı ilan kanalda bulunamadı (${s.bulunamayan.slice(0, 3).join(', ')}).`);
  }
  return satir;
}

/* ---------------- Trendyol ilanlarını barkodla bağlama ---------------- */

export type IlanEslesmesi = {
  barkod: string; stokKodu?: string; kanalFiyat?: number; kanalStok?: number;
  urunId?: string; urunAdi?: string; siteFiyat?: number;
  /** bagli: zaten bağlı · yeni: bağlanabilir · cakisma: ürün başka koda bağlı ya da iki ilan aynı ürüne düştü · yok: sitede karşılığı yok */
  durum: 'bagli' | 'yeni' | 'cakisma' | 'yok';
  not?: string;
  /** Çift ilan: bu ilan sitedeki ürüne uyuyor ama ürün Trendyol'da BAŞKA bir ilana bağlı (aynı ürün iki kez satışta) */
  cift?: boolean;
  /** Fazla ilan olarak işaretlenip stoğu 0 yapılan (kapalı) ek ilan */
  fazlaKapali?: boolean;
  /** Çift ilanda ürünün şu an bağlı olduğu barkod */
  bagliBarkod?: string;
};

/**
 * Trendyol'daki tüm onaylı ilanları site ürünleriyle eşler: önce daha önce elle eşleştirilen kodlar,
 * sonra barkod = ürünün GTIN'i (teknik özelliklerdeki "Barkod"), sonra barkod/stok kodu = ürünün SKU'su.
 * `bagla` ise yalnız tek anlamlı yeni eşleşmeler kaydedilir; mevcut bağlantılara ve FİYATA dokunulmaz.
 * `yalniz` verilirse yalnız o barkodlar bağlanır.
 */
export async function trendyolIlanlariniEsle(bagla: boolean, yalniz?: string[]): Promise<{ satirlar: IlanEslesmesi[]; baglanan: number }> {
  const [ilanlar, ayar, magaza] = await Promise.all([
    trendyolTumIlanlar(AbortSignal.timeout(45_000)), envanterAyarlariOku(), magazaOku(true),
  ]);
  const k = ayar.kanallar.trendyol;
  const urunler = new Map(magaza.urunler.map((u) => [u.id, u]));
  const gtin = new Map<string, string>();
  const sku = new Map<string, string>();
  for (const u of magaza.urunler) {
    const g = urunGtin(u);
    if (g) gtin.set(g, u.id);
    if (u.sku) sku.set(kodNormal(u.sku), u.id);
  }
  const koduBagli = new Map(Object.entries(k.urunler).filter(([, e]) => e.kod).map(([id, e]) => [e.kod!, id]));
  const kapatilanSet = new Set(k.kapatilanFazlaBarkodlar ?? []);
  const satirlar: IlanEslesmesi[] = ilanlar.map((i) => {
    const satir: IlanEslesmesi = { barkod: i.barkod, stokKodu: i.stokKodu, kanalFiyat: i.fiyat, kanalStok: i.stok, durum: 'yok' };
    const elle = ayar.eslesmeler[kodNormal(i.barkod)] ?? (i.stokKodu ? ayar.eslesmeler[kodNormal(i.stokKodu)] : undefined);
    const urunId = koduBagli.get(i.barkod) ?? (elle && urunler.has(elle) ? elle : undefined) ?? gtin.get(i.barkod)
      ?? sku.get(kodNormal(i.barkod)) ?? (i.stokKodu ? sku.get(kodNormal(i.stokKodu)) ?? gtin.get(i.stokKodu) : undefined);
    if (!urunId) return satir;
    const u = urunler.get(urunId)!;
    Object.assign(satir, { urunId, urunAdi: `${u.marka} ${u.kisaAd}`, siteFiyat: kanalHedefFiyati(u, k).hedef });
    const mevcut = k.urunler[urunId]?.kod;
    if (mevcut === i.barkod) satir.durum = 'bagli';
    else if (mevcut) {
      satir.bagliBarkod = mevcut;
      const stokSifir = (i.stok ?? 0) === 0;
      if (stokSifir || kapatilanSet.has(i.barkod)) {
        satir.durum = 'cakisma';
        satir.fazlaKapali = true;
        satir.not = `Fazla ilan kapatıldı (stoğu 0). Ana ilan: ${mevcut}.`;
      } else {
        satir.durum = 'cakisma'; satir.cift = true;
        satir.not = `Çift ilan: bu ürün Trendyol’da ${mevcut} barkodlu ilana bağlı. Aynı ürün iki ilanla satılırsa tek stok iki kez satılabilir; hangisinin kalacağını seçin.`;
      }
    }
    else satir.durum = 'yeni';
    return satir;
  });
  // Aynı ürüne birden çok yeni ilan düştüyse hiçbiri otomatik bağlanmaz (bunlar da çift ilandır)
  const sayac = new Map<string, number>();
  for (const s of satirlar) if (s.durum === 'yeni') sayac.set(s.urunId!, (sayac.get(s.urunId!) ?? 0) + 1);
  for (const s of satirlar) if (s.durum === 'yeni' && sayac.get(s.urunId!)! > 1) {
    s.durum = 'cakisma'; s.cift = true;
    s.not = 'Çift ilan: birden çok Trendyol ilanı bu ürüne uyuyor. Hangisinin kalacağını seçin; diğerinin stoğu 0 yapılır.';
  }
  // Çift ilan listesini kaydet (İş Merkezi uyarısı için); yalnız değiştiyse yazılır
  const ciftler = new Map<string, Set<string>>();
  for (const s of satirlar) if (s.cift && s.urunId) {
    const g = ciftler.get(s.urunId) ?? new Set<string>();
    if (s.bagliBarkod) g.add(s.bagliBarkod);
    g.add(s.barkod);
    ciftler.set(s.urunId, g);
  }
  const ciftListe = [...ciftler].map(([urunId, b]) => ({ urunId, barkodlar: [...b].sort().slice(0, 20) })).sort((a, b) => a.urunId.localeCompare(b.urunId));
  if (JSON.stringify(ciftListe) !== JSON.stringify(k.ciftIlanlar ?? [])) {
    await envanterAyarlariGuncelle((a) => { a.kanallar.trendyol.ciftIlanlar = ciftListe; }).catch(() => undefined);
  }
  const sira = { yeni: 0, cakisma: 1, yok: 2, bagli: 3 } as const;
  satirlar.sort((a, b) => sira[a.durum] - sira[b.durum] || (a.urunAdi ?? a.barkod).localeCompare(b.urunAdi ?? b.barkod, 'tr'));
  const yeniler = satirlar.filter((s) => s.durum === 'yeni' && (!yalniz || yalniz.includes(s.barkod)));
  const baglananlar = new Set<IlanEslesmesi>();
  if (bagla && yeniler.length) {
    await envanterAyarlariGuncelle((a) => {
      baglananlar.clear(); // güncelleme çakışınca yeniden çalışabilir
      const kanal = a.kanallar.trendyol;
      if (kanal.bekleyenStok) throw new PazaryeriApiHatasi('Trendyol’un önceki stok işlemi onaylanınca tekrar deneyin (birkaç dakika).');
      const kullanilan = new Set(Object.values(kanal.urunler).map((e) => e.kod).filter(Boolean));
      const tarih = new Date().toISOString();
      for (const s of yeniler) {
        if (kanal.urunler[s.urunId!]?.kod || kullanilan.has(s.barkod)) continue;
        // Yalnız bağlantı: fiyat takibi kapalı başlar, Trendyol'daki fiyat olduğu gibi kalır.
        kanal.urunler[s.urunId!] = {
          ...kanal.urunler[s.urunId!], kod: s.barkod, satista: true, fiyatTakip: false,
          ...(s.kanalFiyat !== undefined ? { kanalFiyat: s.kanalFiyat, kanalFiyatTarih: tarih } : {}),
        };
        a.eslesmeler[kodNormal(s.barkod)] = s.urunId!;
        kullanilan.add(s.barkod);
        baglananlar.add(s);
      }
    });
    for (const s of baglananlar) s.durum = 'bagli';
  }
  return { satirlar, baglanan: baglananlar.size };
}

/** Bir Hepsiburada ilanının sitedeki karşılığı (Hepsiburada ilanları ekranı ve otomatik eşleştirme kullanır). */
export type HbIlanEslesmesi = {
  /** Kanaldaki ilan (fiyat, stok, kilit ve satış durumu) */
  ilan: HbIlani;
  urunId?: string; urunAdi?: string; siteFiyat?: number;
  /**
   * bagli: stok ortak · yeni: sitede aynı SKU/barkod var, bağlanabilir · cakisma: ürün başka HB ilanına bağlı ya da birden çok ilan
   * aynı ürüne düştü (çift ilan) · kapali: ürün "Hepsiburada'da satılmaz" işaretli · yok: sitede karşılığı yok
   */
  durum: 'bagli' | 'yeni' | 'cakisma' | 'kapali' | 'yok';
  not?: string;
  cift?: boolean;
  /** Stoğu 0 yapılarak kapatılmış fazla ilan */
  fazlaKapali?: boolean;
  /** Çift ilanda ürünün şu an bağlı olduğu HB kodu */
  bagliKod?: string;
};

/**
 * Hepsiburada'daki ilanları okur; satıcı stok kodu (merchantSku), barkod (GTIN) veya eşleştirme tablosu üzerinden
 * sitedeki ürünlerle (satista === false işaretliler hariç) eşleştirir. Fiyata dokunmaz; yalnız ortak stok bağlantısını kurar.
 * `bagla` ise yalnız tek anlamlı yeni eşleşmeler kaydedilir; `yalniz` verilirse yalnız o kodlar (merchantSku ya da HB SKU) bağlanır.
 * Çift ilan listesi yalnız canlı HB bağlantısında kaydedilir (test/SIT verisi gerçek kayıtlara yazılmaz).
 */
export async function hepsiburadaIlanlariniEsle(bagla = false, yalniz?: string[]): Promise<{ satirlar: HbIlanEslesmesi[]; ilanSayisi: number; baglanan: number; eslesmeyenIlanlar: string[] }> {
  const sinyal = AbortSignal.timeout(35_000);
  const [ilanlar, ayar, magaza] = await Promise.all([hbTumIlanlar(sinyal), envanterAyarlariOku(), magazaOku(true)]);
  const k = ayar.kanallar.hepsiburada;
  const urunler = new Map(magaza.urunler.map((u) => [u.id, u]));
  const gtin = new Map<string, string>();
  const sku = new Map<string, string>();
  for (const u of magaza.urunler) {
    const g = urunGtin(u);
    if (g) gtin.set(kodNormal(g), u.id);
    if (u.sku) sku.set(kodNormal(u.sku), u.id);
  }
  const koduBagli = new Map<string, string>();
  for (const [id, e] of Object.entries(k.urunler)) if (e.kod) koduBagli.set(kodNormal(e.kod), id);
  const kapatilan = new Set((k.kapatilanFazlaBarkodlar ?? []).map(kodNormal));

  const satirlar: HbIlanEslesmesi[] = ilanlar.map((i) => {
    const mNorm = kodNormal(i.merchantSku);
    const hNorm = kodNormal(i.hbSku);
    const satir: HbIlanEslesmesi = { ilan: i, durum: 'yok' };
    const bagliId = koduBagli.get(mNorm) ?? koduBagli.get(hNorm);
    const elle = ayar.eslesmeler[mNorm] ?? ayar.eslesmeler[hNorm];
    const urunId = (bagliId && urunler.has(bagliId) ? bagliId : undefined)
      ?? (elle && urunler.has(elle) ? elle : undefined) ?? sku.get(mNorm) ?? gtin.get(mNorm);
    if (!urunId) return satir;
    const u = urunler.get(urunId)!;
    Object.assign(satir, { urunId, urunAdi: `${u.marka} ${u.kisaAd}`, siteFiyat: kanalHedefFiyati(u, k).hedef });
    const e = k.urunler[urunId];
    if (bagliId === urunId) satir.durum = 'bagli';
    else if (e?.kod) {
      satir.bagliKod = e.kod;
      satir.durum = 'cakisma';
      if ((i.stok ?? 0) === 0 || kapatilan.has(mNorm)) {
        satir.fazlaKapali = true;
        satir.not = `Fazla ilan (stoğu 0). Bu ürünün ana Hepsiburada ilanı: ${e.kod}.`;
      } else {
        satir.cift = true;
        satir.not = `Çift ilan: bu ürün Hepsiburada’da ${e.kod} kodlu ilana bağlı. Aynı ürün iki ilanla satılırsa tek stok iki kez satılabilir; hangisinin kalacağını seçin.`;
      }
    } else if (e?.satista === false) {
      satir.durum = 'kapali';
      satir.not = 'Bu ürün “Hepsiburada’da satılmaz” olarak işaretli (Satış kanalları › Ürün eşleştirme). Bağlamak için önce işareti kaldırın.';
    } else satir.durum = 'yeni';
    return satir;
  });
  // Aynı ürüne birden çok yeni ilan düştüyse hiçbiri otomatik bağlanmaz (bunlar da çift ilandır)
  const sayac = new Map<string, number>();
  for (const s of satirlar) if (s.durum === 'yeni') sayac.set(s.urunId!, (sayac.get(s.urunId!) ?? 0) + 1);
  for (const s of satirlar) if (s.durum === 'yeni' && sayac.get(s.urunId!)! > 1) {
    s.durum = 'cakisma'; s.cift = true;
    s.not = 'Çift ilan: birden çok Hepsiburada ilanı bu ürüne uyuyor. Hangisinin kalacağını seçin; diğerinin stoğu 0 yapılır.';
  }
  if (pazaryeriApiDurumu('hepsiburada') === 'canli') {
    const ciftler = new Map<string, Set<string>>();
    for (const s of satirlar) if (s.cift && s.urunId) {
      const g = ciftler.get(s.urunId) ?? new Set<string>();
      if (s.bagliKod) g.add(s.bagliKod);
      g.add(s.ilan.merchantSku);
      ciftler.set(s.urunId, g);
    }
    const ciftListe = [...ciftler].map(([urunId, b]) => ({ urunId, barkodlar: [...b].sort().slice(0, 20) })).sort((a, b) => a.urunId.localeCompare(b.urunId));
    if (JSON.stringify(ciftListe) !== JSON.stringify(k.ciftIlanlar ?? [])) {
      await envanterAyarlariGuncelle((a) => { a.kanallar.hepsiburada.ciftIlanlar = ciftListe; }).catch(() => undefined);
    }
  }
  const sira = { yeni: 0, cakisma: 1, kapali: 2, yok: 3, bagli: 4 } as const;
  satirlar.sort((a, b) => sira[a.durum] - sira[b.durum] || (a.urunAdi ?? a.ilan.merchantSku).localeCompare(b.urunAdi ?? b.ilan.merchantSku, 'tr'));

  const istenen = yalniz ? new Set(yalniz.map(kodNormal)) : undefined;
  const yeniler = satirlar.filter((s) => s.durum === 'yeni' && (!istenen || istenen.has(kodNormal(s.ilan.merchantSku)) || istenen.has(kodNormal(s.ilan.hbSku))));
  const baglananlar = new Set<HbIlanEslesmesi>();
  if (bagla && yeniler.length) {
    const tarih = new Date().toISOString();
    await envanterAyarlariGuncelle((a) => {
      baglananlar.clear(); // güncelleme çakışınca yeniden çalışabilir
      const kanal = a.kanallar.hepsiburada;
      if (kanal.bekleyenStok) throw new PazaryeriApiHatasi('Hepsiburada’nın önceki stok işlemi onaylanınca tekrar deneyin (birkaç dakika).');
      const kullanilan = new Set(Object.values(kanal.urunler).map((e) => kodNormal(e.kod)).filter(Boolean));
      for (const s of yeniler) {
        const urunId = s.urunId!;
        if (kanal.urunler[urunId]?.satista === false || kanal.urunler[urunId]?.kod) continue;
        const mNorm = kodNormal(s.ilan.merchantSku);
        if (kullanilan.has(mNorm) || kullanilan.has(kodNormal(s.ilan.hbSku))) continue;
        // Yalnız bağlantı: fiyat takibi kapalı başlar, Hepsiburada'daki fiyat olduğu gibi kalır.
        kanal.urunler[urunId] = {
          ...kanal.urunler[urunId], kod: s.ilan.merchantSku, satista: true, fiyatTakip: false,
          ...(s.ilan.fiyat !== undefined ? { kanalFiyat: s.ilan.fiyat, kanalFiyatTarih: tarih } : {}),
        };
        a.eslesmeler[mNorm] = urunId;
        a.eslesmeler[kodNormal(s.ilan.hbSku)] = urunId;
        kullanilan.add(mNorm);
        baglananlar.add(s);
      }
    });
    for (const s of baglananlar) s.durum = 'bagli';
  }
  const eslesmeyenIlanlar = satirlar.filter((s) => s.durum === 'yok').map((s) => s.ilan.merchantSku || s.ilan.hbSku);
  return { satirlar, ilanSayisi: ilanlar.length, baglanan: baglananlar.size, eslesmeyenIlanlar };
}
