/**
 * AL LULU HOME — 03.12.2026: kanal başına gerçek kargo firması, HB/Trendyol siparişinden desi, HB "fatura yüklü" bilgisi.
 * Dış ağa çıkmaz, canlı veriye dokunmaz.
 * Çalıştırma: node tests/kargo-desi-hb-fatura.mjs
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
process.env.VERI_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'kargo-desi-'));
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

try {
  const tarife = await vite.ssrLoadModule('/src/lib/hepsiburadaTarife.ts');
  const py = await vite.ssrLoadModule('/src/lib/pazaryeri.ts');

  await test('Kargo firması adı tablo koduna çevrilir (Trendyol DHL eCommerce, HB hepsiJET)', () => {
    assert.equal(tarife.kargoKodu('DHL eCommerce Marketplace'), 'dhl');
    assert.equal(tarife.kargoKodu('hepsiJET'), 'hepsijet');
    assert.equal(tarife.kargoKodu('hepsiJET XL'), 'hepsijetxl');
    assert.equal(tarife.kargoKodu('Aras Kargo Marketplace'), 'aras');
    assert.equal(tarife.kargoKodu(''), undefined);
  });

  await test('Fiyat hesabında her kanal kendi son gerçek kargo firmasını kullanır; yoksa ayar', () => {
    const son = { trendyol: 'DHL eCommerce Marketplace', hepsiburada: 'hepsiJET' };
    const ayar = { hbKargoFirmasi: 'aras' };
    assert.equal(tarife.kanalKargoFirmasi('trendyol', son, ayar), 'dhl');
    assert.equal(tarife.kanalKargoFirmasi('hepsiburada', son, ayar), 'hepsijet');
    assert.equal(tarife.kanalKargoFirmasi('web', son, ayar), 'aras');
    assert.equal(tarife.kanalKargoFirmasi('trendyol', {}, { hbKargoFirmasi: 'aras', tyKargoFirmasi: 'surat' }), 'surat');
    assert.equal(tarife.kanalKargoFirmasi('hepsiburada', {}, {}), 'aras');
  });

  await test('24 desilik sehpa: Trendyol (DHL) kargosu Aras’tan yüksek, kâr buna göre düşer', () => {
    const g = { fiyat: 400000, oranBp: 440, komisyonKdvDahil: true, urunKdv: 10, desi: 24, islemBedeli: 0, hizmetBedeli: 0, stopajBp: 100, maliyet: 68182 };
    const aras = tarife.satisHesabi({ ...g, kargoFirmasi: 'aras' });
    const dhl = tarife.satisHesabi({ ...g, kargoFirmasi: 'dhl' });
    assert.equal(aras.kalemler[1].net, 28238);
    assert.equal(dhl.kalemler[1].net, 44099);
    assert.equal(aras.netKar - dhl.netKar, 44099 - 28238);
    // Stopaj kârdan düşmez (gelir vergisine mahsup edilen peşin vergi), yalnız hesaba yatandan düşer
    assert.equal(dhl.stopaj, Math.round(dhl.kdvHaricSatis / 100));
    assert.equal(dhl.netKar, dhl.kdvHaricSatis - dhl.kesintiNet - g.maliyet);
  });

  const hbSatir = (ek = {}) => ({
    orderNumber: '4453128653', orderDate: '2026-12-02T11:46:24Z', lineItemId: 'l1', quantity: 1, totalPrice: 1500,
    merchantSku: 'K1330404', productName: 'Tefal', status: 'Delivered', cargoCompanyModel: { name: 'hepsiJET' }, ...ek,
  });

  await test('HB sipariş satırındaki birim desi (deci) kaleme yazılır', () => {
    const [s] = py.hepsiburadaSatirlari([hbSatir({ deci: 0.75 })]);
    assert.equal(s.kalemler[0].desi, 0.75);
    const [s2] = py.hepsiburadaSatirlari([hbSatir({ deci: 0 })]);
    assert.equal(s2.kalemler[0].desi, undefined);
  });

  await test('HB "hasInvoice: true" siparişte fatura yüklü olarak işaretlenir', () => {
    assert.equal(py.hepsiburadaSatirlari([hbSatir({ hasInvoice: true })])[0].faturaYuklu, true);
    assert.equal(py.hepsiburadaSatirlari([hbSatir({ hasInvoice: false })])[0].faturaYuklu, undefined);
  });

  await test('HB siparişi ancak her etkin paket için fatura görüldüğünde tamamlanır', () => {
    const ilk = hbSatir({ packageNumber: 'P1', hasInvoice: true });
    const ikinci = hbSatir({ lineItemId: 'l2', packageNumber: 'P2', hasInvoice: false });
    const kontrol = (ek) => py.hepsiburadaSatirlari([ilk, { ...ikinci, ...ek }])[0].faturaYuklu;
    assert.equal(kontrol({}), undefined);
    assert.equal(kontrol({ hasInvoice: 'true' }), true);
    assert.equal(kontrol({ status: 'Cancelled' }), true);
    assert.equal(kontrol({ status: 'Open', packageNumber: undefined }), undefined);
  });

  await test('Trendyol paketi cargoDeci verirse tek ürünlü pakette birim desi olur; vermezse dokunulmaz', () => {
    const paket = (ek = {}) => ({
      shipmentPackageId: 4409539388, orderNumber: '11898419292', orderDate: Date.parse('2026-12-02T15:49:00Z'),
      shipmentPackageStatus: 'Shipped', cargoProviderName: 'DHL eCommerce Marketplace', packageTotalPrice: 2500,
      lines: [{ quantity: 1, lineUnitPrice: 2500, barcode: 'ALH-ZIG-5234-CVZ', productName: 'Zigon', id: 1 }], ...ek,
    });
    assert.equal(py.trendyolPaketi(paket({ cargoDeci: 18 })).kalemler[0].desi, 18);
    assert.equal(py.trendyolPaketi(paket()).kalemler[0].desi, undefined);
  });

  await test('Birleştirmede kanalın "fatura yüklü" bilgisi siparişe kalıcı yazılır', () => {
    const ayar = py.bosAyarlar();
    const magaza = { urunler: [] };
    const [gelen] = py.hepsiburadaSatirlari([hbSatir({ hasInvoice: true, deci: 0.75 })]);
    const sonuc = py.birlestir([gelen], new Map(), magaza, ayar, 'api', '2026-12-03T12:00:00.000Z');
    const kayit = sonuc.kayitlar[0];
    assert.ok(kayit, 'kayıt oluşmalı');
    assert.ok(kayit.kanalFaturaYuklu, 'kanalFaturaYuklu yazılmalı');
    assert.equal(kayit.kalemler[0].desi, 0.75);
  });
  // 06.12.2026: teslimden SONRA HB'ye yüklenen fatura eşitlemede görülmüyordu (3 sipariş "Fatura kesilecek"te kaldı).
  // Artık faturası beklenen siparişler için HB sipariş detayı ayrıca sorulur.
  await test('HB sipariş detayı: kalemde hasInvoice true/"true" → yüklü; false → değil; yalnız okuma (GET), sipariş no adreste', async () => {
    const api = await vite.ssrLoadModule('/src/lib/pazaryeriApi.ts');
    const eski = { ...process.env };
    Object.assign(process.env, { HEPSIBURADA_MERCHANT_ID: '11111111-2222-3333-4444-555555555555', HEPSIBURADA_KULLANICI: 'qa', HEPSIBURADA_PAROLA: 'qa', HEPSIBURADA_USER_AGENT: 'qa_dev', HEPSIBURADA_ORTAM: 'canli' });
    const gercek = globalThis.fetch;
    const cagri = [];
    let yanit = {};
    globalThis.fetch = async (u, o = {}) => { cagri.push({ url: String(u), yontem: o.method ?? 'GET' }); return new Response(JSON.stringify(yanit), { status: 200, headers: { 'content-type': 'application/json' } }); };
    try {
      const sor = () => api.hbFaturaYukluMu('4000000001', AbortSignal.timeout(5000));
      yanit = { items: [{ lineItemId: 'a', status: 'Delivered', hasInvoice: true }] };
      assert.equal(await sor(), true);
      yanit = { items: [{ lineItemId: 'a', hasInvoice: 'true' }, { lineItemId: 'b', hasInvoice: false }] };
      assert.equal(await sor(), true, 'pakette bir kalem yüklüyse paketin faturası yüklü');
      yanit = { items: [{ packageNumber: 'P1', hasInvoice: true }, { packageNumber: 'P2', hasInvoice: false }] };
      assert.equal(await sor(), false, 'ikinci paketin faturası eksik');
      yanit.items[1].hasInvoice = true;
      assert.equal(await sor(), true);
      yanit = { items: [{ lineItemId: 'a', hasInvoice: false }] };
      assert.equal(await sor(), false);
      yanit = { totalCount: 0, items: null };
      assert.equal(await sor(), undefined, 'kalem yoksa bilinmiyor');
      assert.ok(cagri.every((c) => c.yontem === 'GET' && /oms-external\.hepsiburada\.com\/orders\/merchantid\/.+\/ordernumber\/4000000001$/.test(c.url)), cagri.map((c) => c.url).join(' '));
    } finally {
      globalThis.fetch = gercek;
      for (const k of Object.keys(process.env)) if (!(k in eski)) delete process.env[k];
    }
  });
  // 06.12.2026 canlı hata: günlük HB komisyon güncellemesi ürünün finans kaydını baştan yazıp paketleme alanlarını siliyordu
  await test('HB komisyon güncellemesi kaydın paketleme, paket ölçüsü, desi dayanağı ve maliyet alanlarını korur', async () => {
    const hk = await vite.ssrLoadModule('/src/lib/hepsiburadaKomisyon.ts');
    const eski = { kategori: 'zuccaciye', desi: 6, kdv: 20, maliyet: 541667, paketleme: 2000, paketOlcu: { en: 30, boy: 20, yukseklik: 20 }, desiKaynak: 'olculen', paketDetay: { patpatM2: 2, koli: 'kucuk', koruyucu: 0, sarf: 800 } };
    const y = hk.hbKomisyonKaydi(eski, { oranBp: 900, vadeGun: 28 }, undefined, '2026-12-06T10:00:00Z');
    assert.deepEqual([y.paketleme, y.paketOlcu, y.desiKaynak, y.paketDetay, y.maliyet, y.desi], [2000, eski.paketOlcu, 'olculen', eski.paketDetay, 541667, 6]);
    assert.deepEqual([y.kategori, y.oranBp, y.oranKaynak, y.vadeGun], ['elle', 900, 'hepsiburada', 28]);
  });
} finally {
  await vite.close();
}
console.log(`\n${gecen} geçti, ${kalan} kaldı`);
process.exit(kalan ? 1 : 0);
