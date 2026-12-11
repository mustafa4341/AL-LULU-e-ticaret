/**
 * QA-05 — Fatura taslağı ekranı tarayıcı testi (YALNIZ yalıtılmış sanal panelde: tests/qa04/sanal-sunucu.mjs, .env'siz klasör).
 * Senaryolar: bireysel (TCKN yok), kurumsal, farklı fatura adresi. Her senaryoda taslak açılır, "Bilgileri düzelt" açılır,
 * ekran görüntüsü alınır ve (kip=sonra) davranış doğrulanır:
 *   - Satıcı kutusu görünür ve salt okunur; satıcı bilgisi alıcı alanlarına yazılmaz.
 *   - Bireyselde firma/vergi dairesi/vergi no alanları gizli; kurumsalda TCKN alanı gizli.
 *   - Hiçbir şey değiştirmeden kaydetmek neden sormaz ve iz oluşturmaz.
 *   - Fatura adresinde il/ilçe tekrar etmez.
 * Kullanım: node tests/qa05/fatura-ekran.mjs <http://127.0.0.1:4329> <giris.txt> <çıktı klasörü> <once|sonra> [playwright-core klasörü]
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const [adres, girisDosyasi, cikti, kip = 'sonra', pwYol = process.env.PLAYWRIGHT_CORE] = process.argv.slice(2);
const kok = new URL(adres);
if (!['127.0.0.1', 'localhost'].includes(kok.hostname)) throw new Error('Yalnız yerel sanal panelde çalışır.');
const { chromium } = await import(pathToFileURL(path.join(pwYol, 'index.mjs')).href);
fs.mkdirSync(cikti, { recursive: true });
const tarayici = await chromium.launch();
const sayfa = await (await tarayici.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
await sayfa.goto(new URL('/yonetim/giris', kok).href);
await sayfa.fill('#parola', fs.readFileSync(girisDosyasi, 'utf8').trim());
await Promise.all([sayfa.waitForNavigation(), sayfa.click('button[type="submit"]')]);

const SENARYOLAR = [
  { ad: 'bireysel-tckn-yok', no: 'AL-QA04-2' },
  { ad: 'kurumsal', no: 'AL-QA05-K' },
  { ad: 'farkli-fatura-adresi', no: 'AL-QA05-F' },
];
let gecen = 0; let kalan = 0;
const test = async (ad, fn) => { try { await fn(); gecen++; console.log('  PASS  ' + ad); } catch (e) { kalan++; console.log('  FAIL  ' + ad + '\n        → ' + e.message); } };
const ac = async (no, genislik = 1366) => {
  await sayfa.setViewportSize({ width: genislik, height: 900 });
  await sayfa.goto(new URL('/yonetim/finans/faturalar?sec=' + encodeURIComponent('web:' + no) + '#secili', kok).href, { waitUntil: 'networkidle' });
  const d = sayfa.locator('details.ft-duzelt');
  if (await d.count()) await d.evaluate((x) => { x.open = true; });
};
for (const s of SENARYOLAR) {
  for (const g of [1366, 375]) {
    await ac(s.no, g);
    const hedef = sayfa.locator('#secili');
    const yol = path.join(cikti, `${kip}-${s.ad}-${g}.png`);
    if (await hedef.count()) await hedef.screenshot({ path: yol }); else await sayfa.screenshot({ path: yol, fullPage: true });
  }
}
if (kip === 'sonra') {
  const gorunur = (ad) => sayfa.locator(`form.ft-duzelt-form [name="${ad}"]`).isVisible();
  await test('Bireysel: firma, vergi dairesi, vergi no gizli; TCKN görünür; satıcı kutusu salt okunur', async () => {
    await ac('AL-QA04-2');
    assert.equal(await gorunur('firma'), false); assert.equal(await gorunur('vergiDairesi'), false); assert.equal(await gorunur('vergiNo'), false);
    assert.equal(await gorunur('tckn'), true);
    const satici = sayfa.locator('.ft-satici');
    assert.ok(await satici.count(), 'satıcı kutusu var');
    assert.equal(await satici.locator('input, textarea, select').count(), 0, 'satıcı bilgisi düzenlenemez');
  });
  await test('Kurumsal seçilince firma/VD/VKN görünür, TCKN gizlenir (sayfa yenilenmeden)', async () => {
    await ac('AL-QA04-2');
    await sayfa.locator('form.ft-duzelt-form input[name="tip"][value="kurumsal"]').check();
    assert.equal(await gorunur('firma'), true); assert.equal(await gorunur('vergiNo'), true); assert.equal(await gorunur('tckn'), false);
  });
  await test('Kurumsal siparişte alıcının firma, VKN ve vergi dairesi siparişten gelir', async () => {
    await ac('AL-QA05-K');
    assert.equal(await sayfa.locator('form.ft-duzelt-form [name="firma"]').inputValue(), 'Örnek Ticaret Ltd. Şti.');
    assert.equal(await sayfa.locator('form.ft-duzelt-form [name="vergiNo"]').inputValue(), '1234567890');
  });
  await test('Hiçbir şey değiştirmeden kaydet: neden sorulmaz, iz oluşmaz, "değişiklik yok" der', async () => {
    await ac('AL-QA04-2');
    await Promise.all([sayfa.waitForNavigation(), sayfa.locator('form.ft-duzelt-form button[type="submit"]').click()]);
    const metin = await sayfa.locator('body').innerText();
    assert.match(metin, /Değişiklik yok/i);
    assert.doesNotMatch(metin, /Taslak geçmişi \(\d+\)/, 'iz oluşmadı');
  });
  await test('Farklı fatura adresi: adres metninde il/ilçe tekrar etmez (taslakta ve formda)', async () => {
    await ac('AL-QA05-F');
    const adresMetni = await sayfa.locator('form.ft-duzelt-form [name="adres"]').inputValue();
    assert.doesNotMatch(adresMetni, /İzmit.*İzmit/i, adresMetni);
    assert.doesNotMatch(adresMetni, /Kocaeli\s*$/i, 'il adres metninin sonuna eklenmez: ' + adresMetni);
  });
  await test('GİB’e hazır taslak ayrı onay istemez; eklenti yoksa kurulum ve ZIP görünür', async () => {
    await ac('AL-QA05-F');
    const eskiOnaylar = sayfa.locator('[name="eylem"]:is([value="taslak-onayla"], [value="taslak-onayla-toplu"], [value="uygun-taslaklari-onayla"])');
    assert.equal(await eskiOnaylar.count(), 0);
    assert.equal(await sayfa.getByRole('link', { name: 'İncele ve Onayla', exact: true }).count(), 0);
    const satir = sayfa.getByRole('row').filter({ has: sayfa.getByRole('link', { name: 'AL-QA05-F', exact: true }) });
    assert.equal(await satir.getByRole('link', { name: 'Aktarıma git', exact: true }).count(), 1);
    assert.equal(await sayfa.locator('#secili .y-ust-aksiyonlar').getByRole('button', { name: 'GİB’e Aktar', exact: true }).count(), 1);
    await sayfa.waitForTimeout(1500);
    const yardim = sayfa.locator('[data-gib-eklenti-yok]');
    assert.ok(await yardim.isVisible(), 'kurulum yardımı görünür');
    assert.match(await yardim.innerText(), /Paketlenmemiş öğe yükle/);
    await sayfa.locator('#secili').screenshot({ path: path.join(cikti, `${kip}-eklenti-kurulum-1366.png`) });
    const yanit = await sayfa.request.get(new URL('/yonetim/finans/gib-eklentisi.zip', kok).href);
    assert.equal(yanit.status(), 200);
    assert.equal(yanit.headers()['content-type'], 'application/zip');
    const govde = await yanit.body();
    assert.equal(govde.readUInt32LE(0), 0x04034b50, 'ZIP imzası');
    for (const ad of ['manifest.json', 'gib-cekirdek.js', 'gib-dosya.js', 'gib.js', 'gib.css', 'panel.js', 'BENIOKU.md']) assert.ok(govde.includes(Buffer.from('al-lulu-gib-eklentisi/' + ad)), ad);
  });
  await test('Bireysel siparişte kurumsal alana yazılan satıcı bilgisi (unvan/VD) kaydedilmez', async () => {
    await ac('AL-QA04-2');
    await sayfa.locator('form.ft-duzelt-form [name="firma"]').evaluate((x) => { x.value = 'Satıcı Unvanı'; });
    await sayfa.locator('form.ft-duzelt-form [name="vergiDairesi"]').evaluate((x) => { x.value = 'Gölcük'; });
    await Promise.all([sayfa.waitForNavigation(), sayfa.locator('form.ft-duzelt-form button[type="submit"]').click()]);
    const metin = await sayfa.locator('#secili').innerText();
    assert.doesNotMatch(metin, /Satıcı Unvanı/);
  });
}
await tarayici.close();
console.log(`\nfatura-ekran (${kip}): ${gecen} geçti, ${kalan} kaldı · görüntüler: ${cikti}`);
process.exit(kalan ? 1 : 0);
