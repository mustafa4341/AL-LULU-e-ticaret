/**
 * AL LULU HOME — 04.12.2026 canlıda görülen iki eşitleme hatası:
 *  1) Hepsiburada'da satıcı kodu sonunda boşlukla kayıtlı ("602-410-06-000/0 "). Site kodu kırpıp gönderiyordu; HB stok
 *     yüklemesini "Done" yapıp satırı "MismatchingSkusSpecified" ile reddediyordu → Vitaquick 6L HB'de 11'de kaldı (site 3).
 *  2) Trendyol siparişi paketi oluşmadan (shipmentPackageId = 0) akışta göründü → "trendyol-0" hayalet kaydı, çift stok düşümü,
 *     faturasız "yeni" sipariş.
 * Dış ağa çıkmaz (fetch taklit edilir), canlı veriye dokunmaz. Çalıştırma: node tests/hb-stok-ty-paket.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

for (const k of Object.keys(process.env)) {
  if (/^(SUPABASE|TRENDYOL|HEPSIBURADA|PAYTR|SMTP|CRON|ZAMANLAYICI|PAZARYERI|YONETIM|OTURUM|MUHASEBECI|VERCEL|DIS_SERVIS|ILK_KURULUM)/.test(k)) delete process.env[k];
}
process.env.VERI_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-stok-ty-paket-'));
process.env.TZ = 'Europe/Istanbul';
const kok = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(pathToFileURL(path.join(kok, 'package.json')).href);
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const vite = await createServer({ root: kok, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });

let gecen = 0; let kalan = 0;
async function test(ad, fn) {
  try { await fn(); gecen++; console.log(`  PASS  ${ad}`); }
  catch (e) { kalan++; console.error(`  FAIL  ${ad}\n        → ${e.stack}`); }
}
const gercekFetch = globalThis.fetch;
async function fetchIle(yanitla, is) {
  const cagrilar = [];
  globalThis.fetch = async (u, o = {}) => {
    const url = new URL(typeof u === 'string' ? u : u.url ?? String(u));
    cagrilar.push({ url, yontem: o.method ?? 'GET', govde: o.body ? JSON.parse(o.body) : undefined });
    return yanitla(url, o);
  };
  try { return await is(cagrilar); } finally { globalThis.fetch = gercekFetch; }
}
const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
const HB = { HEPSIBURADA_MERCHANT_ID: '11111111-2222-3333-4444-555555555555', HEPSIBURADA_KULLANICI: 'qa', HEPSIBURADA_PAROLA: 'qa', HEPSIBURADA_USER_AGENT: 'qa_dev', HEPSIBURADA_ORTAM: 'canli' };
const TY = { TRENDYOL_SATICI_ID: '999999', TRENDYOL_API_KEY: 'qa', TRENDYOL_API_SECRET: 'qa', TRENDYOL_ORTAM: 'canli' };
Object.assign(process.env, HB, TY);
const sinyal = () => AbortSignal.timeout(20_000);

// Canlıdaki ilan kaydının biçimi (04.12.2026, listing API): sonu boşluklu satıcı kodu
const BOSLUKLU = { hepsiburadaSku: 'HBCV0000A64SUV', merchantSku: '602-410-06-000/0 ', price: 13290, availableStock: 11, isSalable: true };
const TEFAL = { hepsiburadaSku: 'HBV00000BJGWD', merchantSku: 'K1330404', price: 989, availableStock: 1, isSalable: true };
const NOT_FOUND = { message: "Exception of type 'ListingService.Business.Exceptions.ListingNotFoundException' was thrown." };

/** HB ilan servisi taklidi: merchantSkuList ile aramada boşluklu kod bulunmaz (canlıdaki gibi), tam listede bulunur. */
function hbIlanServisi(url) {
  if (!/\/listings\/merchantid\//.test(url.pathname)) return undefined;
  const filtre = url.searchParams.get('merchantSkuList');
  if (filtre !== null) {
    const bulunan = [TEFAL].filter((x) => filtre.split(',').includes(x.merchantSku));
    return bulunan.length ? json({ totalCount: bulunan.length, listings: bulunan }) : json(NOT_FOUND, 404);
  }
  return json({ totalCount: 2, listings: [BOSLUKLU, TEFAL] });
}

try {
  const api = await vite.ssrLoadModule('/src/lib/pazaryeriApi.ts');
  const py = await vite.ssrLoadModule('/src/lib/pazaryeri.ts');

  await test('HB: sonu boşluklu satıcı kodu okunur (filtre 404 verse de) ve kırpılmış koda eşlenir', async () => {
    const ilanlar = await fetchIle((url) => hbIlanServisi(url) ?? json({}, 500), () => api.kanalStokOku('hepsiburada', ['602-410-06-000/0'], sinyal()));
    const i = ilanlar.get('602-410-06-000/0');
    assert.ok(i, 'ilan bulunmalı');
    assert.equal(i.stok, 11);
    assert.equal(i.merchantSku, '602-410-06-000/0');
    assert.equal(i.merchantSkuHam, '602-410-06-000/0 ');
    assert.equal(i.hbSku, 'HBCV0000A64SUV');
  });

  await test('HB: filtredeki kodların hiçbiri bulunamazsa (404) stok okuması durmaz, tam listeden tamamlanır', async () => {
    const ilanlar = await fetchIle((url) => hbIlanServisi(url) ?? json({}, 500),
      () => api.kanalStokOku('hepsiburada', ['602-410-06-000/0', 'YOK-KOD'], sinyal()));
    assert.equal(ilanlar.get('602-410-06-000/0')?.stok, 11);
    assert.equal(ilanlar.has('YOK-KOD'), false);
  });

  await test('HB: stok ve fiyat gönderiminde satıcı kodu HB’deki ham haliyle (boşluk dahil) gider; normal kod değişmez', async () => {
    const ilanlar = await fetchIle((url) => hbIlanServisi(url) ?? json({}, 500),
      () => api.kanalStokOku('hepsiburada', ['602-410-06-000/0', 'K1330404'], sinyal()));
    const stokCagri = await fetchIle(() => json({ id: 'yukleme-1' }), async (c) => {
      const id = await api.kanalStokGonder('hepsiburada', [
        { urunId: 'fissler-vitaquick-premium-6l', kod: '602-410-06-000/0', stok: 3 },
        { urunId: 'tefal-5-saniye-dograyici', kod: 'K1330404', stok: 1 },
      ], ilanlar, sinyal());
      assert.equal(id, 'yukleme-1');
      return c;
    });
    assert.match(stokCagri[0].url.pathname, /\/stock-uploads$/);
    assert.deepEqual(stokCagri[0].govde, [
      { merchantSku: '602-410-06-000/0 ', hepsiburadaSku: 'HBCV0000A64SUV', availableStock: 3 },
      { merchantSku: 'K1330404', hepsiburadaSku: 'HBV00000BJGWD', availableStock: 1 },
    ]);
    const fiyatCagri = await fetchIle(() => json({ id: 'fiyat-1' }), async (c) => {
      await api.kanalFiyatGonder('hepsiburada', [{ urunId: 'fissler-vitaquick-premium-6l', kod: '602-410-06-000/0', fiyat: 13290 }], ilanlar, sinyal());
      return c;
    });
    assert.deepEqual(fiyatCagri[0].govde, [{ merchantSku: '602-410-06-000/0 ', hepsiburadaSku: 'HBCV0000A64SUV', price: 13290 }]);
    assert.equal(api.hbYazmaKodu(undefined, 'SITE-KOD'), 'SITE-KOD');
  });

  await test('HB: yükleme "Done" + satır hatası → sebep (MismatchingSkusSpecified) döner, hatasız satır ilan adedinden doğrulanır', async () => {
    const yanit = {
      id: 'yukleme-1', status: 'Done', total: 0,
      errors: [{ elementNo: 1, hepsiburadaSku: 'HBCV0000A64SUV', merchantSku: '602-410-06-000/0 ', errors: ['MismatchingSkusSpecified - Girilen HBSku ve MerchantSku bilgileri yanlış eşleştirildiğinde alınan hatadır.'] }],
    };
    const r = await fetchIle((url) => (/\/stock-uploads\/id\//.test(url.pathname) ? json(yanit) : hbIlanServisi(url) ?? json({}, 500)),
      () => api.kanalStokSonucu('hepsiburada', 'yukleme-1', [
        { urunId: 'fissler-vitaquick-premium-6l', kod: '602-410-06-000/0', stok: 3 },
        { urunId: 'tefal-5-saniye-dograyici', kod: 'K1330404', stok: 1 },
      ], sinyal()));
    assert.equal(r.bekliyor, false);
    assert.deepEqual([...r.basarili], ['K1330404'], 'HB’de adedi tutan satır başarılı sayılır; reddedilen satır sayılmaz');
    assert.equal(r.hatalar.length, 1);
    assert.match(r.hatalar[0], /^602-410-06-000\/0: MismatchingSkusSpecified/);
  });

  await test('HB: hata listesi biçimleri okunur (dizi, nesne, boş)', () => {
    assert.deepEqual(api.hbYuklemeHatalari(undefined), []);
    assert.deepEqual(api.hbYuklemeHatalari([]), []);
    assert.match(api.hbYuklemeHatalari([{ hepsiburadaSku: 'HB1', errors: [{ message: 'Stok negatif olamaz' }] }])[0], /^HB1: Stok negatif olamaz$/);
    assert.match(api.hbYuklemeHatalari({ merchantSku: 'A', message: 'Hata' })[0], /^A: Hata$/);
  });

  const paket = (ek = {}) => ({
    shipmentPackageId: 4413526322, orderNumber: '11903286623', orderDate: Date.parse('2026-12-03T21:30:00Z'),
    shipmentPackageStatus: 'Picking', packageTotalPrice: 12839.05, cargoProviderName: 'DHL eCommerce Marketplace',
    lines: [{ quantity: 1, lineUnitPrice: 12839.05, barcode: '4009209384818', productName: 'Vitaquick 6L', id: 1 }], ...ek,
  });

  await test('Trendyol: paketi oluşmamış satır (shipmentPackageId 0 / "0") sipariş sayılmaz; gerçek paket sayılır', () => {
    assert.equal(py.trendyolPaketiHenuzYok(paket({ shipmentPackageId: 0, shipmentPackageStatus: 'Approved' })), true);
    assert.equal(py.trendyolPaketiHenuzYok(paket({ shipmentPackageId: '0' })), true);
    assert.equal(py.trendyolPaketiHenuzYok(paket({ shipmentPackageId: 0, id: 4413526322 })), true, 'paket alanı 0 ise id’ye bakılmaz');
    assert.equal(py.trendyolPaketi(paket({ shipmentPackageId: 0, shipmentPackageStatus: 'Approved' })), undefined);
    assert.equal(py.trendyolPaketiHenuzYok(paket()), false);
    assert.equal(py.trendyolPaketi(paket()).anahtar, '4413526322');
    // shipmentPackageId hiç yoksa eskisi gibi id kullanılır; id de 0 ise atlanır
    const { shipmentPackageId: _, ...idli } = paket();
    assert.equal(py.trendyolPaketi({ ...idli, id: 4413526322 }).anahtar, '4413526322');
    assert.equal(py.trendyolPaketiHenuzYok({ ...idli, id: 0 }), true);
  });

  await test('Trendyol akışı: aynı siparişin 0 numaralı satırı atlanır, eşitleme durmaz, yalnız gerçek paket gelir', async () => {
    const akis = { content: [paket({ shipmentPackageId: 0, shipmentPackageStatus: 'Approved' }), paket()], hasMore: false };
    const paketler = await fetchIle((url) => (/\/orders\/stream$/.test(url.pathname) ? json(akis) : json({}, 500)),
      () => api.kanalSiparisAl('trendyol', Date.now() - 3600_000, Date.now(), sinyal()));
    assert.deepEqual(paketler.map((p) => p.paketNo), ['4413526322']);
  });
} finally {
  await vite.close();
  console.log(`\nSonuç: ${gecen} geçti, ${kalan} başarısız.`);
  if (kalan) process.exitCode = 1;
}
