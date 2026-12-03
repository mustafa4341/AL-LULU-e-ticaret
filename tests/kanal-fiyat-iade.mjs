/**
 * AL LULU HOME — 03.12.2026 denetimi: "Web fiyatına bağla" düğmesi, iade bildirimi ve alış maliyeti yazıları.
 * Dış ağa çıkmaz, canlı veriye dokunmaz.
 * Çalıştırma: node tests/kanal-fiyat-iade.mjs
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
process.env.VERI_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'kanal-fiyat-iade-'));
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
const oku = (p) => fs.readFileSync(path.join(kok, p), 'utf8');

try {
  const py = await vite.ssrLoadModule('/src/lib/pazaryeri.ts');
  const { kanalHedefFiyati, webeBagliMi, webBaginiUygula, EnvanterAyarSema } = py;
  const urun = (fiyat) => ({ id: 'duetto', fiyat, sepetteIndirim: 0 });
  const kanal = (e, kural = { yuzde: 0, ekTL: 0, yuvarla: false }, ilan) => ({
    fiyatKurali: kural, urunler: { duetto: e }, ilanlar: ilan ? { duetto: ilan } : {},
  });

  await test('Bugünkü durum: kanala özel fiyatlı ürün web fiyatı değişince Trendyol fiyatı değişmez', () => {
    const k = kanal({ kod: '3168430321847', satista: true, ozelFiyat: 2199, fiyatTakip: false });
    assert.equal(webeBagliMi(k, 'duetto'), false);
    assert.equal(kanalHedefFiyati(urun(1999), k).hedef, 2199);
    assert.equal(kanalHedefFiyati(urun(1799), k).hedef, 2199, 'web 1.999 → 1.799 olunca Trendyol 2.199 kalır');
  });

  await test('Web fiyatına bağla: özel fiyat ve ilan fiyatı silinir, takip açılır, web değişince kanal fiyatı da değişir', () => {
    const k = kanal({ kod: '3168430321847', satista: true, ozelFiyat: 2199, fiyatTakip: false }, undefined, { fiyat: 2199, kdv: 20 });
    const hedef = webBaginiUygula(k, urun(1999), true);
    assert.equal(hedef, 1999);
    assert.equal(webeBagliMi(k, 'duetto'), true);
    assert.equal(k.urunler.duetto.ozelFiyat, undefined);
    assert.equal(k.ilanlar.duetto.fiyat, undefined);
    assert.equal(k.urunler.duetto.fiyatTakip, true);
    assert.equal(kanalHedefFiyati(urun(1799), k).hedef, 1799, 'web 1.799 olunca Trendyol hedefi 1.799');
  });

  await test('Web fiyatına bağlı üründe kanal kuralı uygulanır (%10 + 0 TL, ,90 yuvarlama)', () => {
    const k = kanal({ kod: 'x', satista: true, fiyatTakip: true }, { yuzde: 10, ekTL: 0, yuvarla: true });
    assert.equal(webeBagliMi(k, 'duetto'), true);
    assert.equal(kanalHedefFiyati(urun(2000), k).hedef, 2200.9);
  });

  await test('Bağı kopar: kanal fiyatı o anki hedefte sabitlenir, takip kapanır, web artık değiştirmez', () => {
    const k = kanal({ kod: 'x', satista: true, fiyatTakip: true });
    const sabit = webBaginiUygula(k, urun(1999), false);
    assert.equal(sabit, 1999);
    assert.equal(k.urunler.duetto.ozelFiyat, 1999);
    assert.equal(k.urunler.duetto.fiyatTakip, false);
    assert.equal(webeBagliMi(k, 'duetto'), false);
    assert.equal(kanalHedefFiyati(urun(1499), k).hedef, 1999);
  });

  await test('Bağı kopar bağlı olmayan üründe mevcut özel fiyatı korur; eşleşmemiş ürün bağlanamaz', () => {
    const k = kanal({ kod: 'x', satista: true, ozelFiyat: 2500, fiyatTakip: false });
    assert.equal(webBaginiUygula(k, urun(1999), false), 2500);
    assert.throws(() => webBaginiUygula(kanal({ satista: true, fiyatTakip: false }), urun(1999), true), /eşleşmemiş/);
  });

  await test('Satışta olmayan veya takipsiz ilan "web fiyatına bağlı" sayılmaz', () => {
    assert.equal(webeBagliMi(kanal({ kod: 'x', satista: false, fiyatTakip: true }), 'duetto'), false);
    assert.equal(webeBagliMi(kanal({ kod: 'x', satista: true, fiyatTakip: false }), 'duetto'), false);
  });

  await test('İade listesi şeması: eski kayıt boş listeyle okunur, yeni liste korunur', () => {
    const eski = EnvanterAyarSema.parse({ kanallar: { trendyol: { iade: { bekleyen: 0, acik: 2, islenen: [] } } } });
    assert.deepEqual(eski.kanallar.trendyol.iade.liste, []);
    const yeni = EnvanterAyarSema.parse({ kanallar: { trendyol: { iade: { acik: 1, liste: [{ siparisNo: '11886249284', urun: 'K1330404 Rondo', sebep: 'Bedeni/Ebatı Küçük Geldi', bekliyor: false }] } } } });
    assert.equal(yeni.kanallar.trendyol.iade.liste[0].siparisNo, '11886249284');
  });

  await test('İş Merkezi: yoldaki iade de "Önce bunlar"da (kırmızı) ve sipariş/ürün/sebep ile görünür; zil iadeyi sayar', () => {
    const p = oku('src/lib/panelIsleri.ts');
    assert.match(p, /Trendyol’da iade başlatıldı[^\n]*ton: 'kirmizi'/);
    assert.match(p, /Hepsiburada’da iade \/ iptal talebi açıldı[^\n]*ton: 'kirmizi'/);
    assert.doesNotMatch(p, /Yolda olan Trendyol iadesi/);
    assert.match(p, /iadeAciklama\('trendyol', false/);
    const y = oku('src/layouts/Yonetim.astro');
    assert.match(y, /const dikkat = bekleyen \+ stokUyari \+ acikIade;/);
    assert.match(y, /açık iade talebi/);
  });

  await test('Fiyatlandırma: web fiyatına bağlı ürünün kanal fiyatı web değişince sabitlenmez ve kanala gönderilir', () => {
    const s = oku('src/pages/yonetim/fiyatlar.astro');
    assert.match(s, /yeniFiyat !== undefined && !tyBagliWeb && /);
    assert.match(s, /yeniFiyat !== undefined && !hbBagliWeb && /);
    assert.match(s, /if \(yeniFiyat !== undefined && tyBagliWeb && !tyElle\) gonderilecekTy\.add\(id\);/);
    assert.match(s, /value=\{`web-bagla:trendyol:\$\{u\.id\}`\}/);
    assert.match(s, /value=\{`web-coz:hepsiburada:\$\{u\.id\}`\}/);
  });

  await test('Alış hücresi: kutu "Alış · KDV hariç", KDV dahil tutar oranıyla birlikte ayrı yazılır', () => {
    const s = oku('src/pages/yonetim/fiyatlar.astro');
    assert.match(s, /<span>Alış · KDV hariç<\/span>/);
    assert.match(s, /Faturadaki KDV hariç birim fiyat/);
    assert.doesNotMatch(s, /<small class="y-table-note">KDV dahil \{s\.maliyet/);
  });
} finally {
  await vite.close();
}
console.log(`\nSonuç: ${gecen} geçti, ${kalan} başarısız.`);
process.exit(kalan ? 1 : 0);
