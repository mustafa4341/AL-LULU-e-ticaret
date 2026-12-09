/**
 * AL LULU HOME — 03.12.2026 denetimi: iade bildirimi, fiyatların KDV hariç/dahil gösterimi ve alış maliyeti yazıları.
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
  const { kanalHedefFiyati, EnvanterAyarSema } = py;

  await test('Kanal fiyatları ayrı: kanala özel fiyatlı ürünün web fiyatı değişince Trendyol fiyatı değişmez', () => {
    const k = { fiyatKurali: { yuzde: 0, ekTL: 0, yuvarla: false }, urunler: { duetto: { kod: '3168430321847', satista: true, ozelFiyat: 2199, fiyatTakip: false } }, ilanlar: {} };
    assert.equal(kanalHedefFiyati({ id: 'duetto', fiyat: 1999, sepetteIndirim: 0 }, k).hedef, 2199);
    assert.equal(kanalHedefFiyati({ id: 'duetto', fiyat: 1799, sepetteIndirim: 0 }, k).hedef, 2199);
  });

  await test('"Web fiyatına bağla" özelliği yok (kullanıcı kararı: kanal fiyatları ayrı ayrı girilir)', () => {
    assert.doesNotMatch(oku('src/pages/yonetim/fiyatlar.astro'), /web-bagla:|Web fiyatına bağla/);
    assert.doesNotMatch(oku('src/pages/yonetim/fiyatlar/kurallar.astro'), /web-bagla/);
    assert.equal(py.webBaginiUygula, undefined);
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
    // 06.12.2026: zil ayrıca geri dönen kargo, müşteri sorusu ve kanal hatasını sayar; iade talebi "onemli" içinde
    assert.match(y, /const onemli = acikIade \+ donus \+ soru;/);
    assert.match(y, /const dikkat = bekleyen \+ stokUyari \+ onemli \+ kanalHata;/);
    assert.match(y, /açık iade talebi/);
  });

  await test('Fiyatlandırma: web, Trendyol ve HB fiyatının altında KDV hariç tutar ve KDV yazar; başlıklar KDV dahil/hariç', () => {
    const s = oku('src/pages/yonetim/fiyatlar.astro');
    for (const t of ['web', 'ty', 'hb']) assert.match(s, new RegExp(`data-fkm-kdv-not="${t}"`));
    assert.match(s, /Liste fiyatı/);
    assert.match(s, /KDV dahil \(TL\)/);
    assert.match(s, /Alış<br \/><small>TL, KDV hariç<\/small>/);
    assert.match(s, /kdvNotu\(webInput, 'web'\); kdvNotu\(tyInput, 'ty'\); kdvNotu\(hbInput, 'hb'\);/, 'yazarken güncellenir');
  });

  await test('KDV hariç hesabı: 1.999 TL (%20) → KDV hariç 1.665,83 TL, KDV 333,17 TL; 4.000 TL (%10) → 3.636,36 + 363,64', () => {
    const haric = (tl, kdv) => Math.round(Math.round(tl * 100) * 100 / (100 + kdv));
    assert.equal(haric(1999, 20), 166583); assert.equal(199900 - haric(1999, 20), 33317);
    assert.equal(haric(4000, 10), 363636); assert.equal(400000 - haric(4000, 10), 36364);
  });

  await test('Alış hücresi: kutu "Alış · KDV hariç", KDV dahil tutar oranıyla birlikte ayrı yazılır', () => {
    const s = oku('src/pages/yonetim/fiyatlar.astro');
    assert.match(s, /<span>Alış · KDV hariç<\/span>/);
    // 10.12 (QA-07): kutu KDV hariç; altında KDV dahil tutar ve oran ("KDV dahil 9.500 TL (%20 KDV)"), maliyet yoksa "Alış girilmedi"
    assert.ok(s.includes('KDV dahil <b>{para(Math.round(s.maliyet * (100 + s.urunKdv) / 100))}</b> <span class="muted">(%{s.urunKdv} KDV)</span>'));
    assert.ok(s.includes('Alış girilmedi'));
    assert.doesNotMatch(s, /<small class="y-table-note">KDV dahil \{s\.maliyet/);
  });
} finally {
  await vite.close();
}
console.log(`\nSonuç: ${gecen} geçti, ${kalan} başarısız.`);
process.exit(kalan ? 1 : 0);
