/**
 * Hepsiburada katalog (ürün yükleme) entegrasyonu (01.12.2026).
 * Uç noktalar developers.hepsiburada.com "Katalog Ürün Entegrasyonu" belgesinden alındı ve 24.11.2026'da
 * HB test (SIT) ortamında denendi: kategori listesi, kategori özellikleri, özellik değerleri, JSON dosyayla ürün
 * gönderme (multipart "file", version=1) ve trackingId ile durum sorgulama.
 *
 * Akış: taslak (site ürünü ya da Trendyol ilanından) → kategori + zorunlu özellikler → gönder (trackingId)
 * → HB işler ("importStatus") → ürün durumu: İncelenecek / Eşleşen (onay bekler) / Satışa Hazır / Reddedildi.
 * Satışa hazır olan ilan, mevcut "HB ilanlarını eşleştir" akışıyla barkod/stok kodundan site ürününe bağlanır.
 */
import { DogrulamaHatasi } from './depo';
import { kimlikParcasi, type HbIlanTaslagi } from './pazaryeri';
import { PazaryeriApiHatasi, hepsiburadaCagir } from './pazaryeriApi';
import { envanterAyarlariGuncelle, envanterAyarlariOku } from './pazaryeriDepo';
import { ilanAciklamasi, ilanGorselleri, sade, tahminiDesi } from './trendyolIlan';
import type { TyIcerik } from './trendyolApi';
import { markaliUrunAdi, urunGtin } from './urunKimlik';
import type { Urun } from './sema';

type Ham = Record<string, unknown>;
const nesne = (v: unknown): Ham => v && typeof v === 'object' && !Array.isArray(v) ? v as Ham : {};
const dizi = (v: unknown): Ham[] => Array.isArray(v) ? v.map(nesne) : [];
const yazi = (v: unknown) => typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined;
const sinyal = (ms = 25_000) => AbortSignal.timeout(ms);

/** HB yanıtı { success, code, message, data }: success=false ise hata (code 4008 = kayıt yok, boş liste sayılır) */
function veri(govde: unknown, islem: string, bosKodlar: number[] = []): unknown {
  const g = nesne(govde);
  if (g.success === false) {
    if (bosKodlar.includes(Number(g.code))) return [];
    throw new PazaryeriApiHatasi(`${islem}: ${yazi(g.message) ?? 'Hepsiburada isteği reddetti.'}`);
  }
  return g.data;
}

/* ---------------- Kategoriler (uç kategoriler; 12 saat bellekte) ---------------- */

export type HbKategori = { id: number; ad: string; yol: string[] };
let kategoriOnbellek: { tarih: number; liste: HbKategori[] } | undefined;

export async function hbKategoriler(): Promise<HbKategori[]> {
  if (kategoriOnbellek && Date.now() - kategoriOnbellek.tarih < 12 * 3600_000) return kategoriOnbellek.liste;
  const liste: HbKategori[] = [];
  for (let sayfa = 0; sayfa < 10; sayfa++) {
    const { govde } = await hepsiburadaCagir('mpop',
      `/api/categories/get-all-categories?leaf=true&status=ACTIVE&available=true&version=1&page=${sayfa}&size=2000`, 'Hepsiburada kategori listesi', sinyal(40_000));
    const d = veri(govde, 'Hepsiburada kategori listesi');
    for (const c of dizi(d)) {
      const id = Number(c.categoryId);
      const ad = yazi(c.displayName) ?? yazi(c.name);
      if (Number.isSafeInteger(id) && id > 0 && ad) liste.push({ id, ad, yol: (Array.isArray(c.paths) ? c.paths : []).map(String).slice(0, 8) });
    }
    if (nesne(govde).last === true || !dizi(d).length) break;
  }
  if (!liste.length) throw new PazaryeriApiHatasi('Hepsiburada kategori listesi boş döndü.');
  kategoriOnbellek = { tarih: Date.now(), liste };
  return liste;
}

/** Kelimelerin hepsi ad veya yolda geçen kategoriler; adı tam eşleşen önce. En fazla 30. */
export async function hbKategoriAra(terim: string): Promise<HbKategori[]> {
  const kelimeler = sade(terim).split(' ').filter((w) => w.length > 1);
  if (!kelimeler.length) return [];
  const tum = await hbKategoriler();
  const puanli = tum.flatMap((k) => {
    const ad = sade(k.ad), yol = sade(k.yol.join(' '));
    if (!kelimeler.every((w) => ad.includes(w) || yol.includes(w))) return [];
    const puan = (ad === sade(terim) ? 100 : 0) + kelimeler.filter((w) => ad.includes(w)).length * 10 - k.yol.length;
    return [{ k, puan }];
  });
  return puanli.sort((a, b) => b.puan - a.puan).slice(0, 30).map((x) => x.k);
}

/* ---------------- Kategori özellikleri (1 saat bellekte) ---------------- */

export type HbOzellik = {
  id: string; ad: string; zorunlu: boolean; tur: string; coklu: boolean;
  grup: 'urun' | 'varyant';
  /** Yalnız "enum" türünde: HB'nin kabul ettiği seçenekler */
  degerler?: string[];
};
/** Formda sabit alan olarak sorulan temel özellikler (dinamik listede gösterilmez) */
export const HB_TEMEL = new Set(['merchantSku', 'VaryantGroupID', 'UrunAdi', 'UrunAciklamasi', 'Barcode', 'Marka', 'GarantiSuresi', 'tax_vat_rate', 'kg', 'price', 'stock', 'Video1', ...Array.from({ length: 10 }, (_, i) => `Image${i + 1}`)]);
const ozellikOnbellek = new Map<number, { tarih: number; liste: HbOzellik[] }>();

async function hbOzellikDegerleri(kategoriId: number, ozellikId: string): Promise<string[]> {
  const degerler: string[] = [];
  for (let sayfa = 0; sayfa < 6; sayfa++) {
    const { govde } = await hepsiburadaCagir('mpop',
      `/api/categories/${kategoriId}/attribute/${encodeURIComponent(ozellikId)}/values?version=4&page=${sayfa}&size=1000`, 'Hepsiburada özellik değerleri', sinyal());
    const d = dizi(veri(govde, 'Hepsiburada özellik değerleri', [4008]));
    degerler.push(...d.map((x) => yazi(x.value)).filter((x): x is string => !!x));
    if (nesne(govde).last !== false || d.length < 1000) break;
  }
  return [...new Set(degerler)];
}

export async function hbKategoriOzellikleri(kategoriId: number): Promise<HbOzellik[]> {
  const o = ozellikOnbellek.get(kategoriId);
  if (o && Date.now() - o.tarih < 3600_000) return o.liste;
  const { govde } = await hepsiburadaCagir('mpop', `/api/categories/${kategoriId}/attributes?version=1`, 'Hepsiburada kategori özellikleri', sinyal());
  const d = nesne(veri(govde, 'Hepsiburada kategori özellikleri'));
  const ham = [
    ...dizi(d.attributes).map((x) => ({ x, grup: 'urun' as const })),
    ...dizi(d.variantAttributes).map((x) => ({ x, grup: 'varyant' as const })),
  ];
  const liste: HbOzellik[] = ham.flatMap(({ x, grup }) => {
    const id = yazi(x.id), ad = yazi(x.name);
    if (!id || !ad || HB_TEMEL.has(id)) return [];
    return [{ id, ad, zorunlu: x.mandatory === true, tur: yazi(x.type) ?? 'string', coklu: x.multiValue === true, grup }];
  });
  // Seçenekli özelliklerin değerleri (paralel, 6'şar)
  const enumlar = liste.filter((x) => x.tur === 'enum');
  for (let i = 0; i < enumlar.length; i += 6) {
    await Promise.all(enumlar.slice(i, i + 6).map(async (x) => { x.degerler = await hbOzellikDegerleri(kategoriId, x.id).catch(() => undefined); }));
  }
  liste.sort((a, b) => Number(b.zorunlu) - Number(a.zorunlu) || (a.grup === b.grup ? 0 : a.grup === 'varyant' ? -1 : 1));
  ozellikOnbellek.set(kategoriId, { tarih: Date.now(), liste });
  return liste;
}

/* ---------------- Taslak oluşturma ---------------- */

export const hbIlanAnahtari = (barkod: string) => kimlikParcasi(barkod) || 'urun';

/** Site ürün kartından HB taslağı */
export function hbTaslakSitedenOlustur(u: Urun, fiyat: number, stok: number, desi?: number): HbIlanTaslagi {
  return {
    durum: 'taslak', kaynak: 'site', urunId: u.id,
    baslik: markaliUrunAdi(u).slice(0, 200), aciklama: ilanAciklamasi(u),
    barkod: urunGtin(u) ?? (u.sku || u.id).slice(0, 60), stokKodu: (u.sku || u.id).slice(0, 100), varyantGrup: (u.sku || u.id).slice(0, 100),
    marka: u.marka.slice(0, 120), garanti: 24, kdv: 20, desi: desi ?? tahminiDesi(u),
    gorseller: ilanGorselleri(u).slice(0, 10), fiyat: fiyat > 0 ? fiyat : undefined, stok, ozellikler: {}, mesajlar: [],
  };
}

/** Trendyol'daki onaylı ilandan HB taslağı (başlık, açıklama, görseller, barkod, model kodu, fiyat, stok aynen) */
export function hbTaslakTrendyoldanOlustur(c: TyIcerik, ek: { urunId?: string; stok?: number } = {}): HbIlanTaslagi {
  const marka = c.marka?.ad && !/^genel markalar$/i.test(c.marka.ad) ? c.marka.ad : '';
  return {
    durum: 'taslak', kaynak: 'trendyol', urunId: ek.urunId,
    baslik: c.baslik.slice(0, 200), aciklama: (c.aciklama ?? '').slice(0, 30_000),
    barkod: c.barkod.slice(0, 60), stokKodu: (c.stokKodu ?? c.barkod).slice(0, 100), varyantGrup: (c.anaKod ?? c.stokKodu ?? c.barkod).slice(0, 100),
    marka, garanti: 24, kdv: c.kdv !== undefined && [0, 1, 10, 20].includes(c.kdv) ? c.kdv : 20,
    desi: c.desi && c.desi > 0 ? c.desi : undefined,
    gorseller: c.gorseller.filter((g) => /^https:\/\//i.test(g)).slice(0, 10),
    fiyat: c.fiyat, stok: ek.stok ?? c.stok, ozellikler: {}, mesajlar: [],
  };
}

/** Özellik adı eşanlamlıları (Trendyol/site adı → HB adında aranacak kelimeler) */
const AD_ESLERI: [RegExp, RegExp][] = [
  [/^renk$|web color/, /renk/],
  [/materyal|malzeme/, /malzeme|materyal/],
  [/mensei|uretim yeri/, /mensei/],
  [/parca sayisi|adet/, /parca sayisi|adedi|adet/],
  [/boyut|ebat|olcu/, /boyut|ebat|olcu/],
  [/stil|tema/, /stil/],
  [/sekil/, /sekil/],
];
const ULKE: Record<string, string> = { tr: 'turkiye', de: 'almanya', cn: 'cin', it: 'italya', fr: 'fransa', es: 'ispanya' };

function secenekBul(o: HbOzellik, deger: string): string | undefined {
  if (!o.degerler?.length) return undefined;
  let a = sade(deger);
  if (ULKE[a]) a = ULKE[a]!;
  const tam = o.degerler.find((d) => sade(d) === a);
  if (tam) return tam;
  // "TR - (Türkiye)" gibi kodlu seçenekler ve "Krem - Altın" gibi bileşik değerler
  const kapsayan = [...o.degerler].sort((x, y) => x.length - y.length).find((d) => {
    const sd = sade(d);
    return a.length >= 3 && sd.length >= 3 && (sd.includes(a) || a.includes(sd));
  });
  return kapsayan;
}

/**
 * Boş özellikleri kaynak bilgilerden doldurur: aynı/eş adlı özelliğin değeri HB seçeneklerinde varsa seçilir.
 * Doldurulan alan sayısını döndürür; elle girilmiş değerlere dokunmaz.
 */
export function hbOzellikleriOner(t: HbIlanTaslagi, oz: HbOzellik[], kaynak: { ad: string; deger: string }[]): number {
  let n = 0;
  const kaynakSade = kaynak.map((k) => ({ ad: sade(k.ad), deger: k.deger }));
  for (const o of oz) {
    if (t.ozellikler[o.id]) continue;
    const hbAd = sade(o.ad);
    const aday = kaynakSade.filter((k) => k.ad === hbAd || AD_ESLERI.some(([ka, ha]) => ka.test(k.ad) && ha.test(hbAd)));
    for (const k of aday) {
      const deger = o.tur === 'enum' ? secenekBul(o, k.deger) : o.tur === 'string' ? k.deger.slice(0, 2000) : undefined;
      if (deger) { t.ozellikler[o.id] = deger; n++; break; }
    }
    // Menşei boşsa Türkiye (çoğu ürün yerli; kullanıcı formdan değiştirebilir)
    if (!t.ozellikler[o.id] && /mensei/.test(hbAd)) {
      const tr = secenekBul(o, 'Türkiye');
      if (tr) { t.ozellikler[o.id] = tr; n++; }
    }
  }
  return n;
}

/* ---------------- Doğrulama ve gönderim ---------------- */

/** Gönderimden önce eksikler (kullanıcıya gösterilecek Türkçe cümleler) */
export function hbEksikler(t: HbIlanTaslagi, oz: HbOzellik[] | undefined): string[] {
  const e: string[] = [];
  if (!t.kategoriId) e.push('Kategori seçilmedi.');
  else if (!oz) e.push('Kategori özellikleri okunamadı. Göndermeden önce özellikleri yeniden yükleyin.');
  if (t.baslik.length < 5) e.push('Ürün adı çok kısa.');
  if (!t.marka) e.push('Marka boş (Hepsiburada’da kayıtlı marka adını yazın).');
  else if (!sade(t.baslik).startsWith(sade(t.marka))) e.push(`Ürün adı markayla başlamalı (“${t.marka} …”).`);
  if (t.aciklama.replace(/<[^>]+>/g, '').trim().length < 20) e.push('Açıklama çok kısa.');
  if (!/^\S{5,}$/.test(t.barkod)) e.push('Barkod en az 5 karakter olmalı ve boşluk içermemeli.');
  if (t.stokKodu.length < 2) e.push('Satıcı stok kodu en az 2 karakter olmalı.');
  if (!t.gorseller.length) e.push('En az bir görsel gerekli.');
  if (t.gorseller.some((g) => !/^https:\/\/\S+$/i.test(g))) e.push('Görsel adresleri https:// ile başlamalı.');
  if (!t.desi || t.desi <= 0) e.push('Desi girilmedi.');
  if (!t.fiyat) e.push('Satış fiyatı girilmedi.');
  if (t.stok === undefined) e.push('Stok girilmedi.');
  for (const o of oz ?? []) {
    const d = t.ozellikler[o.id]?.trim();
    if (o.zorunlu && !d) e.push(`Zorunlu özellik boş: ${o.ad}.`);
    if (d && o.tur === 'enum' && o.degerler?.length && !o.degerler.includes(d)) e.push(`${o.ad}: “${d}” Hepsiburada seçeneklerinde yok.`);
  }
  return e;
}

const para = (n: number) => (Math.round(n * 100) / 100).toFixed(2).replace('.', ',');

/** Taslak → HB "import" dosyasındaki ürün nesnesi */
export function hbUrunNesnesi(t: HbIlanTaslagi, merchant: string): Ham {
  const ozellikler: Ham = {
    merchantSku: t.stokKodu, VaryantGroupID: t.varyantGrup || t.stokKodu, UrunAdi: t.baslik, UrunAciklamasi: t.aciklama,
    Barcode: t.barkod, Marka: t.marka, GarantiSuresi: t.garanti, tax_vat_rate: String(t.kdv),
    kg: String(t.desi ?? 1).replace('.', ','), price: para(t.fiyat ?? 0), stock: String(t.stok ?? 0),
  };
  t.gorseller.slice(0, 10).forEach((g, i) => { ozellikler[`Image${i + 1}`] = g; });
  for (const [k, v] of Object.entries(t.ozellikler)) if (v && !HB_TEMEL.has(k)) ozellikler[k] = v;
  return { categoryId: t.kategoriId, merchant, attributes: ozellikler };
}

/** Taslakları tek dosyada HB'ye gönderir; trackingId döner. En fazla 100 ürün. */
export async function hbUrunleriGonder(taslaklar: HbIlanTaslagi[], merchant: string): Promise<string> {
  if (!taslaklar.length) throw new DogrulamaHatasi(['Gönderilecek ürün yok.']);
  const dosya = JSON.stringify(taslaklar.slice(0, 100).map((t) => hbUrunNesnesi(t, merchant)));
  const form = new FormData();
  form.append('file', new Blob([dosya], { type: 'application/json' }), 'urunler.json');
  const { govde } = await hepsiburadaCagir('mpop', '/api/products/import?version=1', 'Hepsiburada ürün yükleme', sinyal(40_000), { form });
  const iz = yazi(nesne(veri(govde, 'Hepsiburada ürün yükleme')).trackingId) ?? yazi(nesne(govde).trackingId);
  if (!iz) throw new PazaryeriApiHatasi('Hepsiburada ürün yükleme yanıtında takip numarası (trackingId) yok.');
  return iz;
}

export type HbYuklemeSonucu = {
  stokKodu: string; barkod?: string; hbSku?: string; durum: HbIlanTaslagi['durum']; hbDurum?: string; mesajlar: string[];
};

/** HB ürün durumu metni → taslak durumu (SIT'te görülen: "Incelenecek", "Satışa Hazır"; belge: Eşleşen, Reddedildi, Eksik Bilgi) */
export function hbDurumCevir(importStatus?: string, productStatus?: string): HbIlanTaslagi['durum'] {
  const imp = (importStatus ?? '').toUpperCase();
  if (imp === 'FAILED') return 'hata';
  if (imp === 'PROCESSING' || imp === 'WAITING' || (!imp && !productStatus)) return 'gonderildi';
  const p = sade(productStatus ?? '');
  if (/satisa hazir|matched$|^matched|onaylandi|aktif/.test(p) && !/pre/.test(p)) return 'onaylandi';
  if (/eslesen|pre matched|pre_matched|prematched/.test(p)) return 'eslesen';
  if (/red|reject|eksik|missing/.test(p)) return 'reddedildi';
  return 'incelemede';
}

/** trackingId'nin ürün sonuçları */
export async function hbYuklemeDurumu(trackingId: string): Promise<HbYuklemeSonucu[]> {
  const { govde } = await hepsiburadaCagir('mpop', `/api/products/status/${encodeURIComponent(trackingId)}?version=1&page=0&size=100`, 'Hepsiburada yükleme durumu', sinyal());
  return dizi(veri(govde, 'Hepsiburada yükleme durumu', [4008])).map((x) => {
    const mesajlar = [
      ...dizi(x.importMessages).map((m) => yazi(m.message)),
      ...dizi(x.validationResults).map((m) => yazi(m.message) ?? yazi(m.attributeName)),
      ...(Array.isArray(x.rejectReasonsMessages) ? x.rejectReasonsMessages.map((m) => yazi(m) ?? yazi(nesne(m).message)) : []),
      ...dizi(x.taskDetails).map((m) => yazi(m.reason) ?? yazi(m.message) ?? yazi(m.description)),
    ].filter((m): m is string => !!m).map((m) => m.slice(0, 600)).slice(0, 10);
    const hbDurum = yazi(x.productStatus);
    return {
      stokKodu: yazi(x.merchantSku) ?? '', barkod: yazi(x.barcode), hbSku: yazi(x.hbSku),
      durum: hbDurumCevir(yazi(x.importStatus), hbDurum), hbDurum, mesajlar,
    };
  });
}

/** Eşleşme kararının sonucu: dogrulandi = durum sorgusunda "Eşleşen"den çıktı · isleniyor = HB henüz işlemedi, sonra yeniden sorulacak */
export type HbEslesmeSonucu = { durum: 'dogrulandi' | 'isleniyor'; not?: string };

/**
 * HB'nin katalogdaki ürünle eşlediği ("Eşleşen") ilanları onaylar ya da reddeder (QA02-008).
 * HTTP 200 tek başına başarı değildir: gövdedeki { success:false } ve kalem hataları okunur, ardından (trackingId varsa) durum
 * sorgulanır. HB durumu hâlâ "Eşleşen" gösteriyorsa işlem tamamlandı denmez, "işleniyor" döner.
 */
export async function hbEslesmeKarari(stokKodlari: string[], merchant: string, onay: boolean, trackingId?: string): Promise<HbEslesmeSonucu> {
  if (!stokKodlari.length) throw new DogrulamaHatasi(['Eşleşme kararı verilecek ürün yok.']);
  const islem = `Hepsiburada eşleşme ${onay ? 'onayı' : 'reddi'}`;
  const { govde } = await hepsiburadaCagir('mpop', `/api/products/${onay ? 'approve' : 'reject'}-prematch`, islem, sinyal(),
    { json: [{ merchant, merchantSkuList: stokKodlari.slice(0, 100) }], yanit: 'json' });
  const d = veri(govde, islem);
  const reddedilen = dizi(Array.isArray(d) ? d : nesne(d).items ?? nesne(d).errors ?? nesne(d).failedItems).filter((x) => x.success === false || yazi(x.errorMessage) || yazi(x.error));
  if (reddedilen.length) throw new PazaryeriApiHatasi(`${islem} uygulanmadı: ${reddedilen.map((x) => yazi(x.errorMessage) ?? yazi(x.message) ?? yazi(x.error) ?? 'ret').join(' ').slice(0, 300)}`);
  if (!trackingId) return { durum: 'isleniyor', not: 'Hepsiburada kararı aldı; sonucu birkaç dakika içinde “Durumları yenile” ile görünür.' };
  try {
    const sonuclar = (await hbYuklemeDurumu(trackingId)).filter((x) => stokKodlari.includes(x.stokKodu));
    const bekleyen = sonuclar.some((x) => x.durum === 'eslesen');
    return sonuclar.length && !bekleyen ? { durum: 'dogrulandi' } : { durum: 'isleniyor', not: 'Hepsiburada kararı henüz işlemedi; durum birkaç dakika sonra yeniden sorulacak.' };
  } catch {
    return { durum: 'isleniyor', not: 'Karar gönderildi fakat sonucu doğrulanamadı; durum birkaç dakika sonra yeniden sorulacak.' };
  }
}

const BEKLEYEN = new Set<HbIlanTaslagi['durum']>(['gonderildi', 'incelemede', 'eslesen']);

/**
 * Gönderilmiş taslakların durumunu HB'den okuyup kaydeder (panel açılışı ve otomatik işler).
 * Aynı trackingId bir kez sorgulanır. Dönüş: kullanıcıya gösterilecek kısa notlar.
 */
export async function hbIlanDurumlariniYenile(enFazlaTakip = 8): Promise<string[]> {
  const ayar = await envanterAyarlariOku();
  const bekleyen = Object.entries(ayar.kanallar.hepsiburada.hbIlanlar).filter(([, t]) => t.trackingId && BEKLEYEN.has(t.durum));
  const takipler = [...new Set(bekleyen.map(([, t]) => t.trackingId!))].slice(0, enFazlaTakip);
  if (!takipler.length) return [];
  const notlar: string[] = [];
  const sonuclar = new Map<string, HbYuklemeSonucu[]>();
  for (const iz of takipler) {
    try { sonuclar.set(iz, await hbYuklemeDurumu(iz)); } catch (e) { notlar.push(e instanceof Error ? e.message : 'Hepsiburada durum sorgusu başarısız.'); }
  }
  const simdi = new Date().toISOString();
  await envanterAyarlariGuncelle((a) => {
    for (const t of Object.values(a.kanallar.hepsiburada.hbIlanlar)) {
      if (!t.trackingId || !BEKLEYEN.has(t.durum)) continue;
      const liste = sonuclar.get(t.trackingId);
      if (!liste) continue;
      const s = liste.find((x) => x.stokKodu === t.stokKodu) ?? liste.find((x) => x.barkod === t.barkod);
      t.kontrol = simdi;
      if (!s) continue;
      t.durum = s.durum;
      t.hbDurum = s.hbDurum;
      if (s.hbSku) t.hbSku = s.hbSku;
      t.mesajlar = s.mesajlar;
    }
  });
  return notlar;
}

/** Taslak anahtarı formdan geliyorsa doğrular */
export function hbTaslakBul(hbIlanlar: Record<string, HbIlanTaslagi>, anahtar: string) {
  const t = hbIlanlar[anahtar];
  if (!t) throw new DogrulamaHatasi(['Taslak bulunamadı. Sayfayı yenileyin.']);
  return t;
}
