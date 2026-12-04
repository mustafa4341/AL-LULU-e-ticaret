/**
 * QA-04 §15 — Web ücretsiz kargo sınırı.
 * KULLANICI KARARI (04.12.2026): sınır 1.999 TL kalır ("1999 kalsın"); 1.999 TL ve üzeri sipariş ücretsiz kargo, altı 149 TL.
 * (Protokoldeki 2.000 TL yerine işletme sahibinin kararı geçerlidir; canlıdaki ayar ve duyuru/SSS metni zaten 1.999.)
 * Sınır değerler 1.998 / 1.998,99 / 1.999 / 1.999,01 TL; sepet, ürün sayfası şeridi, Merchant akışı, yasal metin ve fiyat ekranı aynı
 * ayardan ve aynı karşılaştırmayla (≥ sınır → ücretsiz) okumalı. Depodaki varsayılan (tohum) veri ve elle yazılan metinler kuralla aynı.
 * Çalıştırma: node tests/qa04/web-kargo-esigi.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, yukle, assert, KOK } from './_ortam.mjs';

const F = await yukle('/src/lib/fiyat.ts');
const Y = await yukle('/src/lib/yasal.ts');
const KURAL = 1999;
const ik = (esik, fiyat) => ({
  urunler: { u: { id: 'u', marka: 'QA', kisaAd: 'Ürün', fiyat, sku: 'QA-1', sepetteIndirim: 0 } }, setler: {},
  heroId: '', kargo: { ucret: 149, ucretsizEsik: esik, kesimSaati: 14, teslimGun: [1, 3] }, whatsapp: '',
});
const sepet = (esik, fiyat) => F.sepetHesapla([{ tip: 'urun', id: 'u', adet: 1 }], ik(esik, fiyat));

await test('QA04-WEB-KARGO-01', 'Sınır 1.999 TL: 1.998 ve 1.998,99 TL kargolu (149 TL), 1.999 ve 1.999,01 TL ücretsiz', async () => {
  for (const [fiyat, kargo] of [[1998, 149], [1998.99, 149], [1999, 0], [1999.01, 0], [2000, 0], [0.01, 149]]) {
    const o = sepet(KURAL, fiyat);
    assert.equal(o.kargo, kargo, `${fiyat} TL`);
    assert.ok(Math.abs(o.toplam - (fiyat + kargo)) < 1e-9, `${fiyat} TL toplam`);
  }
  assert.equal(sepet(KURAL, 1998.99).kargoyaKalan.toFixed(2), '0.01');
});

await test('QA04-WEB-KARGO-02', 'Sınır ayardan okunur: ayar değişirse sepet ve kalan tutar birlikte değişir (kodda sabit sınır yok)', async () => {
  assert.equal(sepet(2000, 1999).kargo, 149);
  assert.equal(sepet(1000, 1000).kargo, 0);
  assert.equal(sepet(0, 50).kargo, 0, 'sınır 0 → her sipariş ücretsiz (Ayarlar açıklamasıyla aynı)');
});

await test('QA04-WEB-KARGO-03', 'Depodaki varsayılan mağaza ayarı (veri/magaza.json) işletme kuralıyla aynı: 1.999 TL', async () => {
  const m = JSON.parse(fs.readFileSync(path.join(KOK, 'veri/magaza.json'), 'utf8'));
  assert.equal(m.site.kargo.ucretsizEsik, KURAL);
});

await test('QA04-WEB-KARGO-04', 'Yasal metin ve tüm müşteri yüzeyleri sabit sayı değil ayarı kullanır; karşılaştırma her yerde "≥ sınır → ücretsiz"', async () => {
  const metin = Y.teslimatKosullari(Y.yasalSite({ ad: 'A', url: 'https://x', eposta: 'e@x', kargo: { firma: 'F', ucret: 149, ucretsizEsik: KURAL, kesimSaati: 14, teslimGun: [1, 3] }, satici: {} }));
  assert.match(metin, /1\.999(,00)? TL ve üzeri siparişlerde kargo ücretsizdir/);
  const dosyalar = ['src/lib/fiyat.ts', 'src/lib/katalog.ts', 'src/components/UrunSayfasi.astro', 'src/components/KargoSayaci.astro', 'src/pages/urun-akisi.xml.ts', 'src/pages/llms.txt.ts', 'src/pages/yonetim/fiyatlar.astro', 'src/scripts/sepet.ts'];
  for (const d of dosyalar) {
    const k = fs.readFileSync(path.join(KOK, d), 'utf8');
    assert.ok(!/(1\.?999|2\.?000|1\.?000)\s*(TL|₺)?\s*(ve üzeri|üzeri)/i.test(k), `${d}: sabit yazılmış eşik metni`);
    for (const m of k.matchAll(/([\w.?]+)\s*(>=|<=|<|>)\s*([\w.]*ucretsizEsik)/g)) assert.ok(m[2] === '>=' || m[2] === '<', `${d}: "${m[0]}" (≥ ücretsiz / < ücretli olmalı)`);
  }
});

await test('QA04-WEB-KARGO-05', 'Elle yazılan içerik (duyuru şeridi, SSS) sınırla çelişmez: varsayılan mağaza verisindeki her "… TL ve üzeri … kargo" cümlesi 1.999 TL', async () => {
  const ham = fs.readFileSync(path.join(KOK, 'veri/magaza.json'), 'utf8');
  const tutarlar = [...ham.matchAll(/(\d{1,3}(?:\.\d{3})*|\d+)(?:,\d{2})?\s*TL ve üzeri[^"]{0,40}kargo/gi)].map((m) => Number(m[1].replace(/\./g, '')));
  assert.ok(tutarlar.length >= 2, 'duyuru ve SSS cümleleri bulunmalı');
  assert.deepEqual([...new Set(tutarlar)], [KURAL]);
});

await bitir('web-kargo-esigi');
