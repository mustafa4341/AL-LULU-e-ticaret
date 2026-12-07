/**
 * STAB-01 Paket 6 (§6) — Buybox takibi ve manuel onaylı fiyat önerisi (07.12.2026).
 *
 * Canlı bulgu (salt-okunur HB sorgusu, 07.12.2026): buybox-orders yanıtı { variants: [{ sku, buyboxOrders: [{ rank, merchantName,
 * price, originalPrice }] }] } biçiminde. Eski ayrıştırıcı sırayı ve fiyatı satır düzeyinde arıyordu → 17 ilanın hepsinde sıra
 * "bilinmiyor", günlük "başka mağaza önde" uyarısı hiç çıkmıyordu. Ayrıca HB buybox'taki fiyatımız kampanyalı olabilir
 * (liste 1.199 TL, buybox'ta 1.083,90 TL).
 * Bu paket kanıtlar: doğru ayrıştırma, kârı koruyan öneri (zarar sınırında düşürme yok, fiyat dışı sıralamada düşürme yok,
 * buybox bizdeyse artırma önerisi), kampanyalı fiyatın liste fiyatına çevrilmesi, test hesabı verisinin saklanmaması ve
 * hiçbir buybox yolunun fiyat GÖNDERMEMESİ. Dış ağa çıkmaz. Çalıştırma: node tests/opt/buybox.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, yukle, assert, KOK } from '../qa04/_ortam.mjs';

const HB = await yukle('/src/lib/hepsiburadaIlanIslem.ts');
const BB = await yukle('/src/lib/buybox.ts');
const PY = await yukle('/src/lib/pazaryeri.ts');
const oku = (d) => fs.readFileSync(path.join(KOK, d), 'utf8');

// Canlı yanıtın biçimi (rakip adları anonimleştirildi; fiyatlar 07.12 okumasından)
const CANLI = { variants: [
  { sku: 'HBCV00005KFNDR', buyboxOrders: [
    { rank: 1, merchantName: 'RAKIP A', price: 2464.15, dispatchTime: 1, merchantRating: 9.8, originalPrice: 2899 },
    { rank: 2, merchantName: 'RAKIP B', price: 2974.15, dispatchTime: 0, merchantRating: 9.8, originalPrice: 3499 },
    { rank: 3, merchantName: 'AL LULU HOME', price: 3199, dispatchTime: 1, merchantRating: 9.8, originalPrice: 3199 },
  ] },
  { sku: 'HBCV00007LVMXP', buyboxOrders: [
    { rank: 2, merchantName: 'RAKIP A', price: 499, originalPrice: 499 },
    { rank: 1, merchantName: 'Al Lulu Home', price: 449, originalPrice: 449 },
  ] },
  { sku: 'HBCV0000SQW5XQ', buyboxOrders: [{ rank: 1, price: 4000, originalPrice: 4000 }] },
  { sku: 'HBCV00002W3G19', buyboxOrders: [
    { rank: 1, merchantName: 'RAKIP C', price: 292.9 }, { rank: 2, merchantName: 'RAKIP D', price: 292.9 },
    { rank: 3, merchantName: 'RAKIP E', price: 405.9 }, { rank: 7, merchantName: 'AL LULU HOME', price: 1083.9, originalPrice: 1199 },
  ] },
] };

await test('BB-01', 'HB canlı yanıtı: sıramız mağaza adından (büyük/küçük harf farkı yok), ilk 3 satış fiyatı sıralı, satıcı sayısı ve bizim buybox fiyatımız', () => {
  const m = new Map(HB.hbBuyboxAyristir(CANLI, 'Al Lulu Home').map((x) => [x.hbSku, x]));
  assert.deepEqual(m.get('HBCV00005KFNDR'), { hbSku: 'HBCV00005KFNDR', sira: 3, enIyiFiyat: 2464.15, saticiSayisi: 3, fiyatlar: [2464.15, 2974.15, 3199], bizimFiyat: 3199 });
  assert.equal(m.get('HBCV00007LVMXP').sira, 1, 'sıra yanıttaki sırasız listeden de doğru');
  assert.deepEqual(m.get('HBCV00007LVMXP').fiyatlar, [449, 499]);
  assert.equal(m.get('HBCV0000SQW5XQ').sira, undefined, 'tek satıcılı ilanda ad yok: sıra TAHMİN EDİLMEZ');
  assert.equal(m.get('HBCV0000SQW5XQ').saticiSayisi, 1);
  assert.equal(m.get('HBCV00002W3G19').bizimFiyat, 1083.9, 'buybox fiyatı (kampanyalı), liste fiyatı (originalPrice) değil');
  assert.deepEqual(m.get('HBCV00002W3G19').fiyatlar, [292.9, 292.9, 405.9]);
  assert.equal(HB.hbBuyboxAyristir(CANLI, 'Başka Mağaza').find((x) => x.hbSku === 'HBCV00005KFNDR').sira, undefined, 'ad tutmazsa sıra uydurulmaz');
  assert.deepEqual(HB.hbBuyboxAyristir({ variants: [] }, 'x'), []);
  assert.deepEqual(HB.hbBuyboxAyristir(null, 'x'), []);
});

await test('BB-02', 'Önce hata: eski okuma biçimi (satır düzeyinde rank/buyboxPrice) canlı yanıtta sırayı ve lider fiyatı BULAMIYORDU', () => {
  // Eski kod: sira = ilk(x, 'buyboxOrder','order','rank','merchantBuyboxOrder') · teklif listesi: merchants/listings/offers
  const eski = CANLI.variants.map((x) => ({ sira: x.buyboxOrder ?? x.order ?? x.rank, teklifler: x.merchants ?? x.listings ?? x.offers ?? [] }));
  assert.ok(eski.every((x) => x.sira === undefined && x.teklifler.length === 0), 'eski biçimle hiçbir ilanda sıra yok → günlük uyarı hiç üretilmiyordu');
  assert.match(oku('src/lib/hepsiburadaIlanIslem.ts'), /'buyboxOrders', 'merchants'/);
});

const kar = (maliyetTL) => (tl) => { const n = Math.round(tl * 100) - maliyetTL * 100; return { netKar: n, marj: n / Math.round(tl * 100) }; };
const g = (goruntu, ek = {}) => ({ goruntu, karHesapla: kar(1000), guvenliAltKurus: 100_100, hedefKurus: 112_000, ...ek });
const T = '2026-12-07T12:00:00Z';

await test('BB-03', 'Öneri kârı korur: lider zararsız sınırın altındaysa düşürme yok; fiyatımız liderden yüksek değilse (fiyat dışı sıralama) düşürme yok', () => {
  let o = BB.buyboxOnerisi(g({ sira: 3, saticiSayisi: 3, fiyatlar: [950, 1200, 1300], tarih: T }, { bizimTL: 1300 }));
  assert.equal(o.durum, 'zarar-siniri'); assert.equal(o.oneriTL, undefined, 'zarar ettiren fiyat önerilmez');
  o = BB.buyboxOnerisi(g({ sira: 2, saticiSayisi: 3, fiyatlar: [1290, 1250], tarih: T }, { bizimTL: 1250 }));
  assert.equal(o.durum, 'fiyat-disi'); assert.equal(o.oneriTL, undefined);
  o = BB.buyboxOnerisi(g({ sira: 2, saticiSayisi: 2, fiyatlar: [1150, 1300], tarih: T }, { bizimTL: 1300 }));
  assert.equal(o.durum, 'rekabet'); assert.equal(o.oneriTL, 1149); assert.equal(o.oneriKar, 14_900); assert.equal(o.hedefAlti, false);
  o = BB.buyboxOnerisi(g({ sira: 2, saticiSayisi: 2, fiyatlar: [1110, 1300], tarih: T }, { bizimTL: 1300 }));
  assert.equal(o.durum, 'rekabet'); assert.equal(o.hedefAlti, true, 'kârlı ama hedefin altında: işaretlenir');
});

await test('BB-04', 'Buybox bizde: ikinci satıcı belirgin yüksekse kârı artıran (yükselten) öneri; yakınsa "dokunma"; tek satıcı ve veri yok ayrı', () => {
  let o = BB.buyboxOnerisi(g({ sira: 1, saticiSayisi: 2, fiyatlar: [1200, 1400], tarih: T }, { bizimTL: 1200 }));
  assert.equal(o.durum, 'bizde-artir'); assert.equal(o.oneriTL, 1399); assert.ok(o.oneriKar > 20_000);
  o = BB.buyboxOnerisi(g({ sira: 1, saticiSayisi: 2, fiyatlar: [1200, 1210], tarih: T }, { bizimTL: 1200 }));
  assert.equal(o.durum, 'bizde'); assert.equal(o.oneriTL, undefined);
  assert.equal(BB.buyboxOnerisi(g({ saticiSayisi: 1, cokSatici: false, fiyatlar: [4000], tarih: T })).durum, 'tek-satici');
  assert.equal(BB.buyboxOnerisi(g(undefined)).durum, 'veri-yok');
  assert.equal(BB.buyboxOnerisi(g({ saticiSayisi: 5, fiyatlar: [10], tarih: T })).durum, 'veri-yok', 'listede yoksak sıra uydurulmaz');
});

await test('BB-05', 'Kampanyalı buybox fiyatı: karşılaştırma buybox fiyatıyla, öneri liste fiyatına çevrilir, kâr indirimli fiyattan (temkinli)', () => {
  const o = BB.buyboxOnerisi(g({ sira: 3, saticiSayisi: 3, fiyatlar: [1350, 1400, 1440], bizimFiyat: 1440, tarih: T }, { bizimTL: 1600 }));
  assert.equal(o.durum, 'rekabet');
  assert.equal(o.oneriKar, 34_900, 'kâr müşterinin ödeyeceği 1.349 TL’den');
  assert.equal(o.oneriTL, Math.round(1349 * (1600 / 1440) * 100) / 100, 'kutuya yazılacak liste fiyatı aynı indirim oranıyla');
  assert.match(o.not, /kampanya indirimi/);
  // Liste fiyatı lider fiyattan yüksek ama buybox fiyatımız zaten düşükse: düşürme önerilmez
  const o2 = BB.buyboxOnerisi(g({ sira: 2, saticiSayisi: 3, fiyatlar: [1350], bizimFiyat: 1340, tarih: T }, { bizimTL: 1500 }));
  assert.equal(o2.durum, 'fiyat-disi');
});

await test('BB-06', 'Görüntü dönüşümü ve şema: TY yalnız lider fiyatı; HB ilk 3 + satıcı sayısı; ayar şemasından geçer', () => {
  assert.deepEqual(BB.tyGoruntusu({ barkod: 'B', sira: 2, fiyat: 99.999, cokSatici: true }, T), { sira: 2, cokSatici: true, fiyatlar: [100], tarih: T });
  const h = BB.hbGoruntusu({ hbSku: 'X', sira: 3, saticiSayisi: 3, fiyatlar: [1, 2, 3], bizimFiyat: 3 }, T);
  assert.deepEqual(h, { sira: 3, saticiSayisi: 3, cokSatici: true, fiyatlar: [1, 2, 3], bizimFiyat: 3, tarih: T });
  const ayar = PY.bosAyarlar();
  ayar.kanallar.hepsiburada.urunler.u1 = { satista: true, kod: 'K', buybox: h };
  assert.doesNotThrow(() => PY.EnvanterAyarSema.parse(ayar));
});

await test('BB-07', 'Test/kapalı bağlantıda buybox saklanmaz (canlı olmayan pazar verisi fiyat ekranına girmez)', async () => {
  assert.equal(await BB.buyboxGoruntuleriniYaz('hepsiburada', new Map([['u1', { fiyatlar: [1], tarih: T }]])), 0);
  assert.deepEqual(await BB.buyboxTazele(), [], 'API bağlı değilken hiçbir kanal okunmaz');
});

await test('BB-08', 'Fiyat robotu yok: buybox modülü ve bileşeni fiyat gönderen hiçbir işlevi çağırmaz; öneri yalnız kutuya yazılır', () => {
  const kaynak = oku('src/lib/buybox.ts') + oku('src/components/yonetim/BuyboxSatiri.astro');
  for (const yasak of ['fiyatUygula', 'pazaryeriFiyatlariEsitle', 'kanalFiyatGonder', 'tyFiyatGonder', 'hbFiyatGonder', 'magazaGuncelle', "method: 'POST'"]) {
    assert.ok(!kaynak.includes(yasak), `buybox yolu ${yasak} kullanmamalı`);
  }
  const fiyat = oku('src/pages/yonetim/fiyatlar.astro');
  assert.match(fiyat, /eylem === 'buybox-yenile'[\s\S]{0,400}buyboxTazele\(\)/);
  assert.match(fiyat, /data-fkm-oneri-yaz/);
  assert.ok(!fs.existsSync(path.join(KOK, 'src/pages/yonetim/buybox.astro')), 'ayrı sayfa açılmadı');
});

await bitir('stab01-buybox');
