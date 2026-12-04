/**
 * QA-04 §12 — Pazaryeri API dayanıklılığı: yapay HTTP hataları, zaman aşımı, DNS/bağlantı kopması, bozuk/boş gövde, eksik alan,
 * tekrarlanan sayfa imleci, kısmen başarılı yazma. Gerçek Trendyol/Hepsiburada'ya ASLA istek gitmez: fetch test içinde taklit edilir,
 * taklit dışındaki her dış adres ağ kalkanında engellenir. Bağlantı "stage" (test) ortamı ve sahte anahtarlarla kurulur.
 * Çalıştırma: node tests/qa04/pazaryeri-hata.mjs
 */
import { test, bitir, yukle, assert, disIstekler } from './_ortam.mjs';

process.env.TRENDYOL_SATICI_ID = '123456';
process.env.TRENDYOL_API_KEY = 'qa04-sahte-anahtar';
process.env.TRENDYOL_API_SECRET = 'qa04-sahte-sir';
process.env.TRENDYOL_ORTAM = 'stage';
const api = await yukle('/src/lib/pazaryeriApi.ts');

const kalkan = globalThis.fetch;
/** Taklit kanal: her çağrıda sıradaki yanıt üreticisini çalıştırır; istekleri kaydeder. Yalnız stageapigw.trendyol.com kabul edilir. */
function kanal(yanitlar) {
  const istekler = [];
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url));
    if (u.hostname !== 'stageapigw.trendyol.com') return kalkan(url, init);
    istekler.push({ yol: u.pathname, yontem: init?.method ?? 'GET', imlec: u.searchParams.get('nextCursor'), zaman: Date.now() });
    const uret = yanitlar[Math.min(istekler.length - 1, yanitlar.length - 1)];
    return uret(init);
  };
  return istekler;
}
const json = (govde, status = 200, basliklar = {}) => () => new Response(typeof govde === 'string' ? govde : JSON.stringify(govde), { status, headers: { 'content-type': 'application/json', ...basliklar } });
const paket = (o = {}) => ({ shipmentPackageId: 555001, id: 555001, orderNumber: '10000000001', orderDate: Date.parse('2026-12-01T10:00:00Z'), status: 'Created',
  lines: [{ id: 1, barcode: '8690000000001', quantity: 1, amount: 2700, price: 2700, vatBaseAmount: 10, productName: 'Zigon' }], ...o });
const siparisCek = (ms = 30_000) => api.kanalSiparisAl('trendyol', Date.parse('2026-12-01T00:00:00Z'), Date.parse('2026-12-02T00:00:00Z'), AbortSignal.timeout(ms));
const stokGonder = () => api.kanalStokGonder('trendyol', [{ urunId: 'u1', kod: '8690000000001', stok: 3 }], new Map(), AbortSignal.timeout(20_000));

await test('QA04-PY-HATA-01', '500 → 502 → 200: okuma sınırlı tekrarla başarılı olur (3 istek, artan bekleme)', async () => {
  const r = kanal([json({}, 500), json({}, 502), json({ content: [], hasMore: false })]);
  const sonuc = await siparisCek();
  assert.ok(Array.isArray(sonuc.siparisler ?? sonuc) || sonuc, 'sonuç döndü');
  assert.equal(r.length, 3);
  assert.ok(r[2].zaman - r[1].zaman > r[1].zaman - r[0].zaman - 400, 'bekleme artmalı (üstel)');
});

await test('QA04-PY-HATA-02', 'Sürekli 503: tam 3 istekten sonra durur, durum kodu korunur (sonsuz döngü yok)', async () => {
  const r = kanal([json({}, 503)]);
  await assert.rejects(siparisCek(), (e) => e instanceof api.PazaryeriApiHatasi && e.status === 503 && /HTTP 503/.test(e.message));
  assert.equal(r.length, 3);
});

for (const kod of [400, 401, 403, 404, 409]) {
  await test('QA04-PY-HATA-' + kod, `HTTP ${kod}: yeniden denenmez (1 istek), hata kodu ile döner`, async () => {
    const r = kanal([json({ errors: [{ message: 'x' }] }, kod)]);
    await assert.rejects(siparisCek(), (e) => e.status === kod);
    assert.equal(r.length, 1);
  });
}

await test('QA04-PY-HATA-429', '429 + Retry-After 60 sn: bu turda beklenmez/denenmez, mesaj sonraki denemeyi söyler', async () => {
  const r = kanal([json({}, 429, { 'retry-after': '60' })]);
  const t0 = Date.now();
  await assert.rejects(siparisCek(), (e) => e.status === 429 && /60 sn sonra/.test(e.message));
  assert.equal(r.length, 1);
  assert.ok(Date.now() - t0 < 2000);
});

await test('QA04-PY-HATA-ZAMAN', 'Yanıt gelmeyen kanal: dış zaman sınırında durur, takılı kalmaz', async () => {
  const r = kanal([(init) => new Promise((_, ret) => init.signal.addEventListener('abort', () => ret(init.signal.reason)))]);
  const t0 = Date.now();
  await assert.rejects(siparisCek(1500));
  assert.ok(Date.now() - t0 < 4000, 'süre ' + (Date.now() - t0));
  assert.ok(r.length <= 2);
});

await test('QA04-PY-HATA-DNS', 'DNS / bağlantı kopması: okuma 3 kez denenir, sonra anlaşılır hata', async () => {
  const r = kanal([() => { throw new TypeError('fetch failed: getaddrinfo ENOTFOUND'); }]);
  await assert.rejects(siparisCek(), /tamamlanamadı/);
  assert.equal(r.length, 3);
});

await test('QA04-PY-HATA-GOVDE', 'HTTP 200 ama HTML bakım sayfası / boş gövde / liste yerine nesne: başarı SAYILMAZ', async () => {
  kanal([json('<!doctype html><html>Bakım</html>')]);
  await assert.rejects(siparisCek(), /beklenmeyen yanıt/);
  kanal([json('')]);
  await assert.rejects(siparisCek(), /boş yanıt/);
  kanal([json({ content: { tek: 1 }, hasMore: false })]);
  await assert.rejects(siparisCek(), /beklenen listeyi/);
});

await test('QA04-PY-HATA-ALAN', 'Eksik zorunlu alan (sipariş no / tarih): paket sessizce atlanmaz, çekim hata verir', async () => {
  kanal([json({ content: [paket({ orderNumber: undefined })], hasMore: false })]);
  await assert.rejects(siparisCek(), /geçersiz/);
  kanal([json({ content: [paket({ orderDate: 'dün' })], hasMore: false })]);
  await assert.rejects(siparisCek(), /geçersiz/);
});

await test('QA04-PY-HATA-SAYFA', 'Aynı imleç iki kez dönerse (tekrarlanan sayfa) döngüye girilmez; çekim "tamamlanamadı" olur', async () => {
  const r = kanal([json({ content: [paket()], hasMore: true, nextCursor: 'A' }), json({ content: [paket()], hasMore: true, nextCursor: 'A' })]);
  await assert.rejects(siparisCek(40_000), /tamamlanamadı/);
  assert.equal(r.length, 2);
});

await test('QA04-PY-HATA-YAZ-500', 'Stok YAZMA isteği 500 alırsa kendiliğinden tekrarlanmaz (çift uygulama riski) ve başarı sayılmaz', async () => {
  const r = kanal([json({}, 500)]);
  await assert.rejects(stokGonder(), (e) => e.status === 500);
  assert.equal(r.length, 1);
  assert.equal(r[0].yontem, 'POST');
});

await test('QA04-PY-HATA-YAZ-RET', 'Yazma 200 + success:false / errors: reddedildi (422); takip kimliği yoksa başarı denmez', async () => {
  kanal([json({ success: false, errors: [{ message: 'Barkod bulunamadı' }] })]);
  await assert.rejects(stokGonder(), (e) => e.status === 422 && /Barkod bulunamadı/.test(e.message));
  kanal([json({})]);
  await assert.rejects(stokGonder(), /takip kimliği döndürmedi/);
  kanal([json({ batchRequestId: 'b-1' })]);
  assert.equal(await stokGonder(), 'b-1', '"gönderildi" yalnız takip kimliğiyle; uygulandı bilgisi ayrıca batch sorgusundan gelir');
});

await test('QA04-PY-HATA-KALKAN', 'Test boyunca gerçek pazaryeri adresine tek istek bile gitmedi (ağ kalkanı)', async () => {
  globalThis.fetch = kalkan;
  assert.deepEqual(disIstekler, []);
});

await bitir('pazaryeri-hata');
