/**
 * Hepsiburada ilan ve talep (iade) işlemleri (01.12.2026) — Trendyol'daki karşılıklarıyla aynı işler:
 *  • İlan listesi + sitedeki karşılığı + çift ilan tespiti (aynı site ürününe düşen birden çok HB ilanı)
 *  • Buybox sırası: GET listing /buybox-orders/merchantid/{id}?skuList=… (belge: "Stok & Fiyat & Buybox Yönetimi";
 *    SIT'te 200 { variants: [] } döndü; canlı biçim 07.12.2026'da görüldü → hbBuyboxAyristir)
 *  • İade/iptal talepleri: GET oms /claims/merchantId/{id}/status/{status} (belge: "Talep Listeleme & Aksiyonları";
 *    statüler NewRequest, AwaitingAction, AwaitingPreApproval, InDispute, Accepted, Rejected, Refunded, Cancelled; SIT'te [] döndü).
 *    Talep onayı/reddi ve müşteri sorusu cevabı: hepsiburadaTalep.ts + Hepsiburada iade ve sorular ekranı.
 */
import { setKoduMu } from './setKalem';
import { ilanKodlari, kodNormal } from './pazaryeri';
import { PazaryeriApiHatasi, hbTumIlanlar, hbYazmaKodu, hepsiburadaCagir, type HbIlani } from './pazaryeriApi';
import { envanterAyarlariGuncelle, envanterAyarlariOku } from './pazaryeriDepo';
import { magazaOku } from './depo';
import { ekIlanEkle } from './ekIlan';
import { urunGtin } from './urunKimlik';

type Ham = Record<string, unknown>;
const nesne = (v: unknown): Ham => v && typeof v === 'object' && !Array.isArray(v) ? v as Ham : {};
const dizi = (v: unknown): Ham[] => Array.isArray(v) ? v.map(nesne) : [];
const yazi = (v: unknown) => typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined;
const sayi = (v: unknown) => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(',', '.')) : NaN; return Number.isFinite(n) ? n : undefined; };
const ilk = (o: Ham, ...adlar: string[]) => { for (const a of adlar) { const k = Object.keys(o).find((x) => x.toLowerCase() === a.toLowerCase()); if (k && o[k] !== undefined && o[k] !== null) return o[k]; } return undefined; };

/* ---------------- İlanlar + site karşılığı + çift ilan ---------------- */

export type HbIlanSatiri = HbIlani & {
  urunId?: string; urunAdi?: string;
  /** bagli: ortak stok bu ilana yazılıyor · eslesir: sitede aynı kod var, bağlanabilir · cift: aynı ürüne birden çok ilan · yok: sitede karşılığı yok */
  durum: 'bagli' | 'eslesir' | 'cift' | 'yok';
};

/** HB'deki tüm ilanlar ve sitedeki karşılıkları. Çift ilan listesi ayara yazılır (İş Merkezi ve servis kontrolü okur). */
export async function hepsiburadaKatalogu(): Promise<HbIlanSatiri[]> {
  const [ilanlar, ayar, magaza] = await Promise.all([hbTumIlanlar(AbortSignal.timeout(35_000)), envanterAyarlariOku(), magazaOku(true)]);
  const k = ayar.kanallar.hepsiburada;
  const urunAdi = new Map(magaza.urunler.map((u) => [u.id, `${u.marka} ${u.kisaAd}`]));
  const kodlar = new Map<string, string>();
  for (const u of magaza.urunler) {
    const g = urunGtin(u);
    if (g) kodlar.set(kodNormal(g), u.id);
    if (u.sku) kodlar.set(kodNormal(u.sku), u.id);
  }
  const bagliKod = new Map(Object.entries(k.urunler).flatMap(([id, e]) => ilanKodlari(e).map((kod) => [kodNormal(kod), id] as const)));
  const satirlar: HbIlanSatiri[] = ilanlar.filter((i) => !setKoduMu(k, i.merchantSku) && !setKoduMu(k, i.hbSku)).map((i) => {
    const m = kodNormal(i.merchantSku), h = kodNormal(i.hbSku);
    const bagli = bagliKod.get(m) ?? bagliKod.get(h);
    const urunId = bagli ?? ayar.eslesmeler[m] ?? ayar.eslesmeler[h] ?? kodlar.get(m);
    const gecerli = urunId && urunAdi.has(urunId) ? urunId : undefined;
    return { ...i, urunId: gecerli, urunAdi: gecerli ? urunAdi.get(gecerli) : undefined, durum: bagli ? 'bagli' : gecerli ? 'eslesir' : 'yok' };
  });
  // Aynı site ürününe satışta birden çok ilan → çift (stoğu 0 olan fazla ilanlar sayılmaz)
  const gruplar = new Map<string, HbIlanSatiri[]>();
  for (const s of satirlar) if (s.urunId && s.satista && (s.stok ?? 0) > 0) gruplar.set(s.urunId, [...(gruplar.get(s.urunId) ?? []), s]);
  // Stoğu ortak tutulan ek ilanlar (QA02 EK-01) çift ilan uyarısı üretmez: ana + ek ilanların hepsi bağlıdır
  const cift = [...gruplar].filter(([, g]) => g.length > 1 && g.some((s) => s.durum !== 'bagli'));
  for (const [, g] of cift) for (const s of g) if (s.durum !== 'bagli') s.durum = 'cift';
  const ciftListe = cift.map(([urunId, g]) => ({ urunId, barkodlar: g.map((s) => s.merchantSku).sort().slice(0, 20) })).sort((a, b) => a.urunId.localeCompare(b.urunId));
  if (JSON.stringify(ciftListe) !== JSON.stringify(k.ciftIlanlar ?? [])) {
    await envanterAyarlariGuncelle((a) => { a.kanallar.hepsiburada.ciftIlanlar = ciftListe; }).catch(() => undefined);
  }
  const sira = { cift: 0, eslesir: 1, yok: 2, bagli: 3 } as const;
  return satirlar.sort((a, b) => sira[a.durum] - sira[b.durum] || a.merchantSku.localeCompare(b.merchantSku, 'tr'));
}

/* ---------------- Buybox ---------------- */

export type HbBuybox = {
  hbSku: string; sira?: number; enIyiFiyat?: number; saticiSayisi?: number;
  /** İlk üç satıcının satış fiyatı (TL, 1. sıra önce). Liste fiyatı (originalPrice) DEĞİL: buybox satış fiyatıyla yarışır. */
  fiyatlar: number[];
  /** Listede bizim satırımızın fiyatı (mağaza adıyla bulunursa) */
  bizimFiyat?: number;
};

/** Mağaza adı karşılaştırması: büyük/küçük harf, boşluk ve noktalama farkı yok sayılır (HB "AL LULU HOME" yazar) */
const magazaAnahtari = (s: string) => s.toLocaleUpperCase('tr').replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Buybox yanıtını okur (saf). Canlı yanıt (07.12.2026 salt-okunur sorguyla görüldü):
 *   { variants: [{ sku, buyboxOrders: [{ rank, merchantName, price, originalPrice, dispatchTime, merchantRating }] }] }
 * Bizim sıramız listede mağaza adımızın geçtiği satırın `rank`'idir; ad bulunamazsa sıra BİLİNMİYOR kalır (tahmin edilmez).
 * Eski/savunmacı biçimler (düz sıra alanı, merchants/offers listesi) de okunur.
 */
export function hbBuyboxAyristir(govde: unknown, magazaAdi?: string): HbBuybox[] {
  const g = nesne(govde);
  const kayitlar = Array.isArray(govde) ? dizi(govde) : dizi(ilk(g, 'variants', 'items', 'data'));
  const bizim = magazaAdi ? magazaAnahtari(magazaAdi) : '';
  const sonuc: HbBuybox[] = [];
  for (const x of kayitlar) {
    const hbSku = yazi(ilk(x, 'hepsiburadaSku', 'hbSku', 'sku'));
    if (!hbSku) continue;
    const teklifler = dizi(ilk(x, 'buyboxOrders', 'merchants', 'listings', 'offers'))
      .map((t, i) => ({ sira: sayi(ilk(t, 'rank', 'buyboxOrder', 'order')) ?? i + 1, fiyat: sayi(ilk(t, 'price', 'salePrice')), ad: yazi(ilk(t, 'merchantName', 'name')) }))
      .sort((a, b) => a.sira - b.sira);
    const benim = bizim ? teklifler.find((t) => t.ad && magazaAnahtari(t.ad) === bizim) : undefined;
    const fiyatlar = teklifler.map((t) => t.fiyat).filter((f): f is number => f !== undefined && f > 0).slice(0, 3).map((f) => Math.round(f * 100) / 100);
    sonuc.push({
      hbSku,
      sira: benim?.sira ?? sayi(ilk(x, 'buyboxOrder', 'merchantBuyboxOrder')),
      enIyiFiyat: fiyatlar[0] ?? sayi(ilk(x, 'buyboxPrice', 'winnerPrice', 'lowestPrice')),
      saticiSayisi: sayi(ilk(x, 'merchantCount', 'sellerCount')) ?? (teklifler.length || undefined),
      fiyatlar,
      ...(benim?.fiyat !== undefined ? { bizimFiyat: Math.round(benim.fiyat * 100) / 100 } : {}),
    });
  }
  return sonuc;
}

/** Satıcının ilanlarının buybox sırası (1 = sepete ekle sizde). En fazla 200 SKU, 10'arlı sorgu. Yalnız okuma. */
export async function hbBuybox(hbSkular: string[], magazaAdi?: string): Promise<Map<string, HbBuybox>> {
  const sonuc = new Map<string, HbBuybox>();
  const liste = [...new Set(hbSkular.filter((s) => /^[A-Za-z0-9-]{3,40}$/.test(s)))].slice(0, 200);
  if (!liste.length) return sonuc;
  const ad = magazaAdi ?? (await magazaOku()).site.ad;
  const sinyal = AbortSignal.timeout(40_000);
  // SIT'te doğrulandı (01.12.2026): "maximum length of skuList is 10"
  for (let i = 0; i < liste.length; i += 10) {
    // 404 = bu SKU'lar için buybox kaydı yok (SIT'te tek satıcılı ilanlarda görüldü) → boş sayılır
    const { govde } = await hepsiburadaCagir('listing', `/buybox-orders/merchantid/{M}?skuList=${encodeURIComponent(liste.slice(i, i + 10).join(','))}`, 'Hepsiburada buybox', sinyal)
      .catch((e) => { if (e instanceof PazaryeriApiHatasi && e.status === 404) return { govde: {} }; throw e; });
    for (const b of hbBuyboxAyristir(govde, ad)) sonuc.set(b.hbSku, b);
  }
  return sonuc;
}

/* ---------------- İade / iptal talepleri ---------------- */

export const HB_TALEP_ACIK = ['NewRequest', 'AwaitingAction', 'AwaitingPreApproval', 'InDispute'] as const;
export const HB_TALEP_ADLARI: Record<string, string> = {
  NewRequest: 'Yeni talep', AwaitingAction: 'İşlem bekliyor (ürün depoya ulaştı)', AwaitingPreApproval: 'Ön onay bekliyor', InDispute: 'İtirazda',
  Accepted: 'Kabul edildi', Rejected: 'Reddedildi', Refunded: 'Para iadesi yapıldı', Cancelled: 'İptal edildi',
};
export type HbTalep = {
  no: string; siparisNo?: string; sku?: string; adet?: number; tur?: string; durum: string; tarih?: string;
  musteri?: string; aciklama?: string; tutar?: number; sonTarih?: string; urun?: string;
};

function talepOku(x: Ham, durum: string): HbTalep | undefined {
  const no = yazi(x.number) ?? yazi(x.id);
  if (!no) return undefined;
  return {
    no, siparisNo: yazi(x.orderNumber), sku: yazi(x.sku), adet: sayi(x.quantity), tur: yazi(x.claimType), durum: yazi(x.status) ?? durum,
    tarih: yazi(x.claimDate), musteri: yazi(x.customerName), aciklama: yazi(x.explanation)?.slice(0, 400),
    tutar: sayi(x.totalPriceAmount) ?? sayi(x.priceAmount), sonTarih: yazi(x.awaitingPreApprovalExpireDate),
    urun: yazi(x.productName)?.slice(0, 80),
  };
}

/** Bir durumdaki taleplerin bütün sayfaları (100'lük). Aynı sayfa tekrar gelirse ya da sınıra ulaşılırsa eksik liste "tam" sayılmaz, hata verir. */
async function hbTalepSayfalari(durum: string, sinyal: AbortSignal): Promise<HbTalep[]> {
  const sonuc = new Map<string, HbTalep>();
  for (let offset = 0; offset < 5000; offset += 100) {
    const { govde } = await hepsiburadaCagir('oms', `/claims/merchantId/{M}/status/${durum}?offset=${offset}&limit=100`, 'Hepsiburada iade talepleri', sinyal);
    const g = nesne(govde);
    const ham = Array.isArray(govde) ? dizi(govde) : dizi(ilk(g, 'items', 'data', 'claims'));
    const once = sonuc.size;
    for (const x of ham) {
      const t = talepOku(x, durum);
      if (t) sonuc.set(t.no, t);
    }
    const toplam = sayi(ilk(g, 'totalCount', 'totalItemCount', 'count'));
    if (ham.length < 100 || (toplam !== undefined && offset + 100 >= toplam)) return [...sonuc.values()];
    if (sonuc.size === once) throw new PazaryeriApiHatasi('Hepsiburada talep listesi aynı sayfayı tekrarladı; liste eksik olduğu için kullanılmadı.');
  }
  throw new PazaryeriApiHatasi('Hepsiburada talep listesi 5.000 kayıt sınırına ulaştı; liste eksik olduğu için kullanılmadı.');
}

/** Açık (aksiyon bekleyen) taleplerin tamamı. */
export async function hbAcikTalepler(): Promise<HbTalep[]> {
  const sinyal = AbortSignal.timeout(30_000);
  const sonuc = new Map<string, HbTalep>();
  for (const durum of HB_TALEP_ACIK) for (const t of await hbTalepSayfalari(durum, sinyal)) sonuc.set(t.no, t);
  return [...sonuc.values()].sort((a, b) => (b.tarih ?? '').localeCompare(a.tarih ?? ''));
}

/** Otomatik işler: açık talep sayılarını ayara yazar; yeni gelen talepleri döndürür (İş Merkezi/özet için). */
export async function hbTalepleriTakipEt(): Promise<{ yeni: HbTalep[]; bekleyen: number; acik: number }> {
  const talepler = await hbAcikTalepler();
  const ayar = await envanterAyarlariOku();
  const islenen = new Set(ayar.kanallar.hepsiburada.iade.islenen);
  const yeni = talepler.filter((t) => !islenen.has(`${t.no}:${t.durum}`));
  const bekleyen = talepler.filter((t) => t.durum === 'AwaitingAction' || t.durum === 'AwaitingPreApproval').length;
  const acik = talepler.length - bekleyen;
  const liste = talepler.slice(0, 20).map((t) => ({
    siparisNo: String(t.siparisNo ?? t.no).slice(0, 40),
    urun: (t.urun ?? (/^return/i.test(t.tur ?? '') ? 'İade talebi' : /cancel/i.test(t.tur ?? '') ? 'İptal talebi' : 'İade/iptal talebi')).slice(0, 80),
    ...(t.aciklama ? { sebep: t.aciklama.slice(0, 80) } : {}),
    bekliyor: t.durum === 'AwaitingAction' || t.durum === 'AwaitingPreApproval',
  }));
  await envanterAyarlariGuncelle((a) => {
    const x = a.kanallar.hepsiburada.iade;
    x.bekleyen = bekleyen; x.acik = acik; x.tarih = new Date().toISOString();
    x.liste = liste.sort((p, q) => Number(q.bekliyor) - Number(p.bekliyor));
    x.islenen = [...new Set([...yeni.map((t) => `${t.no}:${t.durum}`), ...x.islenen])].slice(0, 400);
  });
  return { yeni, bekleyen, acik };
}

/* ---------------- Çift ilan çözümü ---------------- */

/** Verilen HB ilanlarının stoğunu 0 yapar (listing stock-uploads). */
async function hbIlanStokSifirla(ilanlar: Pick<HbIlani, 'merchantSku' | 'merchantSkuHam' | 'hbSku'>[]) {
  if (!ilanlar.length) return;
  await hepsiburadaCagir('listing', '/listings/merchantid/{M}/stock-uploads', 'Hepsiburada stok sıfırlama', AbortSignal.timeout(20_000),
    { json: ilanlar.map((i) => ({ merchantSku: hbYazmaKodu(i, i.merchantSku), hepsiburadaSku: i.hbSku, availableStock: 0 })) });
}

/**
 * Çift ilanda kalacak HB ilanını seçer: site ürünü bu ilana bağlanır (ortak stok buraya yazılır),
 * aynı ürüne düşen diğer satıştaki ilanların stoğu 0 yapılır. Fiyata dokunulmaz.
 */
export async function hbAnaIlaniSec(urunId: string, merchantSku: string): Promise<{ kapatilan: string[] }> {
  const satirlar = await hepsiburadaKatalogu();
  const secilen = satirlar.find((s) => s.merchantSku === merchantSku);
  if (!secilen) throw new Error(`${merchantSku} Hepsiburada ilanlarınız arasında yok. Listeyi yenileyin.`);
  const digerleri = satirlar.filter((s) => s.urunId === urunId && s.merchantSku !== merchantSku && s.satista && (s.stok ?? 0) > 0);
  await envanterAyarlariGuncelle((a) => {
    const k = a.kanallar.hepsiburada;
    if (k.bekleyenStok) throw new Error('Hepsiburada’nın önceki stok işlemi onaylanınca tekrar deneyin (birkaç dakika).');
    if (setKoduMu(k, merchantSku)) throw new Error('Bu kod sitedeki bir setin ilanına bağlı; tekil ürüne bağlanamaz (Sanal setler ekranı).');
    const baska = Object.entries(k.urunler).find(([id, e]) => id !== urunId && e.kod === merchantSku);
    if (baska) throw new Error(`Bu ilan başka bir site ürününe (${baska[0]}) bağlı.`);
    const onceki = k.urunler[urunId];
    k.urunler[urunId] = { satista: onceki?.satista ?? true, kod: merchantSku, fiyatTakip: onceki?.fiyatTakip ?? false, ...(onceki?.ozelFiyat !== undefined ? { ozelFiyat: onceki.ozelFiyat } : {}) };
    a.eslesmeler[kodNormal(merchantSku)] = urunId;
    a.eslesmeler[kodNormal(secilen.hbSku)] = urunId;
    k.ciftIlanlar = (k.ciftIlanlar ?? []).filter((c) => c.urunId !== urunId);
    k.kapatilanFazlaBarkodlar = [...new Set([...(k.kapatilanFazlaBarkodlar ?? []).filter((b) => b !== merchantSku), ...digerleri.map((d) => d.merchantSku)])].slice(0, 500);
  });
  await hbIlanStokSifirla(digerleri);
  return { kapatilan: digerleri.map((d) => d.merchantSku) };
}

/** Çift HB ilanını kapatmadan ortak stoğa bağlar (QA02 EK-01): ürünün ana ilanı değişmez, bu ilan "ek ilan" olur; fiyatına dokunulmaz. */
export async function hbEkIlanBagla(urunId: string, merchantSku: string): Promise<void> {
  const satirlar = await hepsiburadaKatalogu();
  const secilen = satirlar.find((s) => s.merchantSku === merchantSku);
  if (!secilen) throw new Error(`${merchantSku} Hepsiburada ilanlarınız arasında yok. Listeyi yenileyin.`);
  await envanterAyarlariGuncelle((a) => ekIlanEkle(a, 'hepsiburada', urunId, merchantSku, [secilen.hbSku]));
}

/* ---------------- Müşteri soruları (Satıcıya Sor) ---------------- */

/**
 * Cevap bekleyen müşteri sorusu sayısı: GET /api/v1.0/issues/count?merchantId=… → { waitingForAnswer, answered, reported, autoClosedInLastWeek }
 * (belge "Satıcıya Sor Entegrasyonu"). İş Merkezi sayısı; sorular ve cevap: hepsiburadaTalep.ts.
 * Bu servis için ayrı yetki gerekebilir (SIT hesabımızda 401 döndü): 401/403'te `undefined` döner, hata sayılmaz.
 */
export async function hbSoruSayisi(): Promise<number | undefined> {
  try {
    const { govde } = await hepsiburadaCagir('soru', '/api/v1.0/issues/count?merchantId={M}', 'Hepsiburada müşteri soruları', AbortSignal.timeout(15_000));
    return sayi(ilk(nesne(govde), 'waitingForAnswer'));
  } catch (e) {
    if (e instanceof PazaryeriApiHatasi && (e.status === 401 || e.status === 403)) return undefined;
    throw e;
  }
}
