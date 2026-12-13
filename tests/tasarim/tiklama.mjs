/**
 * Panel 3.0 tıklama denetimi: yeni ekranlardaki seçim, çekmece, sekme, taslak ve formlar gerçek tarayıcıda çalışıyor mu?
 * Yalnız sanal panelde (tests/tasarim/sanal-panel.mjs) çalıştırılır: node tests/tasarim/tiklama.mjs <adres> <parola dosyası> <playwright-core>
 */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const [K, parolaYolu, pw] = process.argv.slice(2);
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(K ?? '')) throw new Error('Yalnız yerel sanal panelde çalışır.');
const { chromium } = await import(pathToFileURL(pw + '/index.mjs').href);
const t = await chromium.launch(); const b = await t.newContext({ viewport: { width: 1440, height: 900 } }); const s = await b.newPage();
const hatalar = []; s.on('pageerror', (e) => hatalar.push(e.message));
await s.goto(K + '/yonetim'); await s.fill('#parola', fs.readFileSync(parolaYolu, 'utf8').trim()); await Promise.all([s.waitForNavigation(), s.click('button[type=submit]')]);
let gecti = 0; const dene = async (ad, is) => { try { await is(); gecti++; console.log('  ✓', ad); } catch (e) { process.exitCode = 1; console.log('  ✗', ad, '\n     ', String(e.message).split('\n')[0]); } };
const git = (yol) => s.goto(K + yol, { waitUntil: 'load' }).then(() => s.waitForTimeout(350));

await dene('İş Merkezi: dönem seçici geçen aya geçer ve rakam değişir', async () => {
  await git('/yonetim'); const once = await s.textContent('.gb-kpiler strong');
  await s.click('.gb-donem > summary'); await s.click('.gb-donem > div a:nth-child(2)'); await s.waitForLoadState();
  assert.match(s.url(), /\?ay=\d{4}-\d{2}/); assert.notEqual(await s.textContent('.gb-kpiler strong'), once);
});
await dene('İş Merkezi: grafik haftalık ve aylık çizilir', async () => {
  await git('/yonetim'); const yol = () => s.getAttribute('[data-cizim] .cizgi.satis', 'd'); const gun = await yol();
  await s.click('[data-aralik="hafta"]'); const hafta = await yol(); await s.click('[data-aralik="ay"]'); const ay = await yol();
  assert.ok(gun !== hafta && hafta !== ay && ay.length > 20);
});
await dene('Siparişler: üç kanaldan seçilen siparişler etiket adresine gider', async () => {
  await git('/yonetim/siparisler'); const kutu = s.locator('[data-sm-sec]'); for (let i = 0; i < 4; i++) await kutu.nth(i).check();
  assert.equal(await s.textContent('[data-sm-sayi]'), '4');
  const [yeni] = await Promise.all([b.waitForEvent('page'), s.click('[data-sm-eylem]')]); await yeni.waitForLoadState();
  assert.equal(new URL(yeni.url()).searchParams.getAll('id').length, 4); assert.match(yeni.url(), /hazirlik\/etiketler/); await yeni.close();
  await s.click('[data-sm-temizle]'); assert.equal(await s.locator('[data-sm-sec]:checked').count(), 0);
});
await dene('Siparişler: web siparişi seçilince belge çubuğu açılır', async () => {
  await git('/yonetim/siparisler?durum=tumu&kanal=web'); await s.locator('[data-y-secim-kutusu]').first().check(); assert.ok(await s.isVisible('[data-y-toplu]'));
  await s.click('[data-sm-tumu]'); await s.waitForTimeout(100); assert.match(await s.textContent('[data-y-secim]'), /\d+ sipariş seçili/);
});
await dene('Siparişler: sağ panel açılır, sekmesi değişir, kapanır', async () => {
  await git('/yonetim/siparisler'); await s.locator('.sm-no-link').first().click(); await s.waitForURL(/sec=/); await s.waitForTimeout(400);
  assert.ok(await s.isVisible('.sp-panel')); await s.click('[data-sp-sekme="kazanc"]'); assert.ok(await s.isVisible('[data-sp-icerik="kazanc"]'));
  await s.click('.sp-panel [data-panel-kapat]'); await s.waitForTimeout(700); assert.equal(await s.locator('.sp-panel:visible').count(), 0);
});
await dene('Siparişler: sayfalama ve sayfa başına kayıt', async () => {
  await git('/yonetim/siparisler'); await s.click('.y-sayfalama a[aria-label="2. sayfa"]'); await s.waitForURL(/sayfa=2/);
  await s.selectOption('.y-sayfalama select', { label: '15' }); await s.waitForURL(/adet=15/); assert.equal(await s.locator('.sm-tablo tbody tr').count(), 15);
});
await dene('Paketleme: bugün gidecekler seçilir, görünüm süzülür', async () => {
  await git('/yonetim/siparisler/hazirlik'); await s.click('[data-hz-bugun]'); assert.match(await s.textContent('[data-hz-sayac]'), /^\d+ seçili/);
  await s.click('a[href="?gorunum=hazirlaniyor"] >> nth=0'); await s.waitForURL(/gorunum=hazirlaniyor/); assert.ok(await s.locator('.hz-tablo tbody tr').count() > 0);
});
await dene('Paketleme: barkod kutusu siparişi çalışma panelinde açar', async () => {
  await git('/yonetim/siparisler/hazirlik'); const no = (await s.locator('.hz-no').first().textContent()).trim(); await s.fill('.hz-okut input', no); await s.keyboard.press('Enter'); await s.waitForURL(/sec=/); assert.ok(await s.isVisible('.sp-panel'));
});
await dene('İadeler: İncele formu açar; ret formu ve onay kutusu yerinde', async () => {
  await git('/yonetim/siparisler/iadeler?durum=bekleyen'); await s.locator('[data-it-ac]').first().click(); const ac = s.locator('.it-ayrinti:visible'); assert.equal(await ac.count(), 1);
  assert.ok(await ac.locator('input[name="kontrol"]').count()); assert.ok(await s.locator('button[value="talep-red"]').count()); assert.ok(await s.locator('button[value="iade-onayla"]').count());
});
await dene('Sorular: hazır cevap, taslak ve gönderim', async () => {
  await git('/yonetim/siparisler/sorular?kanal=trendyol'); await s.locator('[data-soru]').nth(1).click(); const f = s.locator('.ms-detay:visible'); assert.equal(await f.count(), 1);
  await f.locator('[data-sablon]').first().click(); const m = await f.locator('textarea').inputValue(); assert.ok(m.length > 20); await f.locator('[data-taslak-kaydet]').click();
  await s.reload(); await s.waitForTimeout(400); assert.equal(await s.locator('.ms-detay:visible textarea').inputValue(), m);
  await s.locator('.ms-detay:visible button[value="soru-cevapla"]').click(); await s.waitForURL(/ok=/); assert.match(await s.textContent('.y-toast'), /Trendyol/);
});
await dene('Müşteriler: telefonla arama ve tekrar alan görünümü', async () => {
  await git('/yonetim/siparisler/musteriler?kanal=web'); const tel = (await s.locator('.mu-iletisim a').first().textContent()).trim(); await s.fill('.mu-suzgec input[type=search]', tel); await s.click('.mu-suzgec button'); await s.waitForURL(/q=/);
  assert.equal(await s.locator('.mu-tablo tbody tr').count(), 1); await git('/yonetim/siparisler/musteriler?gorunum=tekrar'); assert.ok(await s.locator('.mu-tablo tbody tr').count() > 0);
});
await dene('Faturalar: arşiv seçimi düğmeyi açar, ayrıntı açılır', async () => {
  await git('/yonetim/finans/faturalar?durum=kesildi'); const d = s.locator('#fatura-arsiv-satir-secim button'); assert.ok(await d.isDisabled()); await s.locator('input[form="fatura-arsiv-satir-secim"]').first().check(); assert.ok(await d.isEnabled());
  await git('/yonetim/finans/faturalar'); await s.locator('.fm-no-link').first().click(); await s.waitForURL(/sec=/); assert.ok(await s.locator('#secili').count()); assert.ok(await s.locator('[data-gib-toplu]').count());
});
await dene('Ürünler: kart görünümü hatırlanır, hızlı düzenleme açılır', async () => {
  await git('/yonetim/urunler'); await s.click('[data-ur-gorunum="izgara"]'); await s.reload(); await s.waitForTimeout(300); assert.ok(await s.locator('.ur-liste.is-izgara').count()); await s.click('[data-ur-gorunum="liste"]');
  await s.locator('[data-panel-sec]').first().click(); await s.waitForTimeout(600); assert.ok(await s.isVisible('form[data-editor] input[name="stok"] >> visible=true'));
});
await t.close();
console.log(`\n${gecti} adım geçti${hatalar.length ? ' · sayfa hatası: ' + [...new Set(hatalar)].join(' | ') : ' · sayfa hatası yok'}`);
