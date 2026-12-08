/**
 * QA-04 §24 — 10.000 ürün ve sipariş ile hız testi (sentetik veri, canlıya dokunmaz).
 *
 * 10.000 ürün, 10.000 web siparişi, 10.000 pazaryeri siparişi ve 10.000 finans/ekstre/fatura kaydıyla panelin ağır hesaplarını
 * ölçer: şema doğrulama (her okumada yapılır), satış defteri + toplam + ürün kârlılığı, fatura adayları, sipariş merkezi listesi,
 * çetele/KDV tablosu, Excel (xlsx) üretimi, 5.000 siparişlik pazaryeri aktarım birleştirmesi, web stok ayrımı ve ürün araması.
 * Sınır: tek işlem ≤ 4 sn (Vercel fonksiyonunun varsayılan süresi 10 sn; bir sayfa birkaç hesabı birlikte yapar).
 * Çıktı her işlemin süresini ve bellek kullanımını yazar. Çalıştırma: node tests/qa04/hiz-10bin.mjs
 */
import { test, bitir, yukle, assert, KOK } from './_ortam.mjs';
import fs from 'node:fs';
import path from 'node:path';

const N = Number(process.env.QA04_HIZ_N ?? 10_000);
const SINIR_MS = Number(process.env.QA04_HIZ_SINIR_MS ?? 4000);
const sema = await yukle('/src/lib/sema.ts');
const py = await yukle('/src/lib/pazaryeri.ts');
const fin = await yukle('/src/lib/finans.ts');
const sd = await yukle('/src/lib/satisDefteri.ts');
const fm = await yukle('/src/lib/faturaMerkezi.ts');
const sm = await yukle('/src/lib/siparisMerkezi.ts');
const om = await yukle('/src/lib/onMuhasebe.ts');
const fx = await yukle('/src/lib/finansDisari.ts');
const ar = await yukle('/src/lib/arama.ts');
const depo = await yukle('/src/lib/depo.ts');

const olcumler = [];
/**
 * Saf hesaplar `tekrar` kez ölçülür, ORTANCA süre sınırla karşılaştırılır: aynı süreçte biriken büyük yığının çöp toplaması
 * tek ölçümü 3–4 kat oynatabiliyor (aynı işlem 1,2 sn / 4 sn). Durum değiştiren işlemde tekrar 1.
 */
async function olc(ad, fn, tekrar = 3) {
  const sureler = []; let sonuc; let mb = 0;
  for (let i = 0; i < tekrar; i++) {
    global.gc?.();
    const m0 = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    sonuc = await fn();
    sureler.push(Math.round(performance.now() - t0));
    mb = Math.max(mb, Math.round((process.memoryUsage().heapUsed - m0) / 1048576));
  }
  const ms = [...sureler].sort((a, b) => a - b)[Math.floor(sureler.length / 2)];
  olcumler.push({ ad, ms, sureler, mb });
  console.log(`        ${ad}: ${ms} ms${tekrar > 1 ? ` (ölçümler ${sureler.join(' / ')})` : ''}${mb > 0 ? ` · +${mb} MB` : ''}`);
  assert.ok(ms <= SINIR_MS, `${ad} ${ms} ms > ${SINIR_MS} ms`);
  return sonuc;
}

// ---------- Sentetik veri ----------
const tohum = JSON.parse(fs.readFileSync(path.join(KOK, 'veri', 'magaza.json'), 'utf8'));
const ornek = tohum.urunler.find((u) => u.durum === 'yayinda');
const urunler = Array.from({ length: N }, (_, i) => ({
  ...structuredClone(ornek), id: `qa-urun-${i}`, ad: `QA Ürün ${i} Düdüklü Tencere ${i % 7} Litre`, kisaAd: `QA Ürün ${i}`, marka: ['Fissler', 'Tefal', 'Zwilling', 'Genel'][i % 4],
  sku: `QA-${String(i).padStart(6, '0')}`, fiyat: 500 + (i % 50) * 100, stok: 5 + (i % 20), sepetteIndirim: 0, kampanya: undefined, firsat: undefined,
}));
const magazaHam = { ...tohum, urunler, setler: [] };
const GUN = (i) => new Date(Date.UTC(2026, 10, 1) + (i % 30) * 86_400_000 + (i % 1440) * 60_000).toISOString();
const webHam = Array.from({ length: N }, (_, i) => {
  const u = urunler[i % N]; const adet = 1 + (i % 2); const toplam = u.fiyat * adet;
  return {
    no: `AL2611${String(i).padStart(6, '0')}`, token: 'c'.repeat(32), tarih: GUN(i), durum: ['odendi', 'hazirlaniyor', 'kargoda', 'teslim-edildi'][i % 4],
    musteri: { ad: 'Test', soyad: 'Kişi', tel: '0500' + String(i).padStart(7, '0'), eposta: `t${i}@example.com` },
    teslimat: { il: 'Ankara', ilce: 'Çankaya', adres: 'Test Mahallesi No 1' }, fatura: { tip: 'bireysel' },
    kalemler: [{ tip: 'urun', id: u.id, ad: u.ad, sku: u.sku, icerik: '', parcalar: [{ urunId: u.id, adet }], adet, birimFiyat: u.fiyat, indirim: 0, toplam }],
    urunlerToplami: toplam, setIndirimi: 0, sepetIndirimi: 0, kampanyaIndirimi: 0, kargo: toplam >= 1999 ? 0 : 149, toplam: toplam + (toplam >= 1999 ? 0 : 149),
    stokDusuldu: true, odemeYontemi: 'havale', gecmis: [{ tarih: GUN(i), durum: 'odeme-bekliyor' }, { tarih: GUN(i + 1), durum: 'odendi' }],
  };
});
const pyHam = Array.from({ length: N }, (_, i) => {
  const u = urunler[(i * 7) % N]; const kanal = i % 3 ? 'trendyol' : 'hepsiburada'; const tutar = u.fiyat * 100;
  return {
    id: `${kanal}-${5000000 + i}`, kanal, siparisNo: String(10000000 + i), paketNo: String(5000000 + i), tarih: GUN(i), durum: ['yeni', 'hazirlaniyor', 'kargoda', 'teslim-edildi'][i % 4], hamDurum: '',
    musteri: 'Ayşe Yılmaz', il: 'İstanbul', ilce: 'Kadıköy', toplam: tutar, kaynak: 'api', stokDisi: false, ilkAktarim: GUN(i), sonAktarim: GUN(i), surum: 1,
    kargoFirma: 'DHL eCommerce Marketplace', gecmis: [{ tarih: GUN(i + 1), durum: 'kargoda' }], fatura: { ad: 'Ayşe Yılmaz', adres: 'Moda Cad. 5', il: 'İstanbul', ilce: 'Kadıköy' },
    kalemler: [{ anahtar: 'k1', stok: 'dusuldu', dusulen: 1, eksik: 0, durum: 'kargoda', urunId: u.id, ad: u.ad, adet: 1, tutar, kdvOrani: 20, komisyonBp: 1500, barkod: u.sku }],
  };
});
const finansHam = {
  belgeler: [], giderler: Array.from({ length: 2000 }, (_, i) => ({ id: crypto.randomUUID(), tarih: GUN(i).slice(0, 10), tutar: 10000 + i, not: 'QA gider', kategori: ['reklam', 'paket', 'diger'][i % 3], olusturma: GUN(i) })),
  trendyol: Array.from({ length: N }, (_, i) => ({ id: 'TY-' + (10000000 + i), tarih: GUN(i + 7).slice(0, 10), brut: 100000, indirim: 0, iade: 0, komisyon: 15000, hizmet: 1319, kargo: 12000, diger: 0, stopaj: 909 })),
  olaylar: [],
  hbUrunler: Object.fromEntries(urunler.map((u, i) => [u.id, { kategori: 'elle', desi: 2 + (i % 10), kdv: 20, maliyet: Math.round(u.fiyat * 50), paketleme: 2000 }])),
  maliyetGecmisi: Object.fromEntries(urunler.map((u) => [u.id, [{ an: '2026-01-01T00:00:00Z', maliyet: Math.round(u.fiyat * 50) }]])),
  faturalar: Array.from({ length: N / 2 }, (_, i) => ({ id: crypto.randomUUID(), kanal: 'trendyol', kayit: pyHam[i].id, siparisNo: pyHam[i].siparisNo, no: `GIB2026${String(i).padStart(9, '0')}`, tarih: GUN(i + 1).slice(0, 10), alici: 'Ayşe Yılmaz', matrah: 83333, kdv: 16667, toplam: 100000, olusturma: GUN(i + 1), iletim: { durum: 'gonderildi', mesaj: 'ok' } })),
};

let magaza; let web; let pazar; let finans; let defter;
await test('QA04-HIZ-01', `Şema doğrulama: ${N.toLocaleString('tr')} ürün, ${N.toLocaleString('tr')} web + ${N.toLocaleString('tr')} pazaryeri siparişi, finans kaydı`, async () => {
  magaza = await olc('MagazaSema (ürünler)', () => sema.MagazaSema.parse(magazaHam));
  web = await olc('SiparisSema × N', () => webHam.map((s) => sema.SiparisSema.parse(s)));
  pazar = await olc('PazaryeriSiparisSema × N', () => pyHam.map((s) => py.PazaryeriSiparisSema.parse(s)));
  finans = await olc('FinansSema', () => fin.FinansSema.parse(finansHam));
  assert.equal(magaza.urunler.length, N);
});
await test('QA04-HIZ-02', 'Satış defteri (20.000 satış), toplam ve ürün kârlılığı', async () => {
  defter = await olc('satisDefteri', () => sd.satisDefteri({ webSiparisleri: web, pazaryeriSiparisleri: pazar, magaza, finans, kanalDurumuBul: () => 'canli' }));
  assert.ok(defter.length >= 2 * N * 0.99, `defter satırı ${defter.length}`);
  const t = await olc('defterToplami', () => sd.defterToplami(defter));
  assert.ok(Number.isFinite(t.netKar));
  const uk = await olc('urunKarliligi', () => sd.urunKarliligi(defter));
  assert.ok(uk.length > 0);
});
await test('QA04-HIZ-03', 'Fatura adayları (20.000 sipariş, 5.000 kayıtlı fatura) ve sipariş merkezi listesi', async () => {
  const a = await olc('faturaAdaylari', () => fm.faturaAdaylari(finans, web, pazar, undefined, Date.parse('2026-12-04T12:00:00Z')));
  assert.ok(a.length > 0);
  const s = await olc('siparisMerkeziOlustur', () => sm.siparisMerkeziOlustur({ webSiparisleri: web, pazaryeriSiparisleri: pazar, magaza, finans, simdi: Date.parse('2026-12-04T12:00:00Z'), kanalDurumuBul: () => 'canli' }));
  assert.equal(s.length, 2 * N);
});
await test('QA04-HIZ-04', 'Ön muhasebe: çetele (bir ay), KDV tablosu (iki ay), Excel dosyası (20.000 satırlık satış defteri)', async () => {
  await olc('ceteleHareketleri (Kasım)', () => om.ceteleHareketleri(finans, defter, '2026-11-01', '2026-11-30'));
  await olc('kdvTablosu (Kasım–Aralık)', () => om.kdvTablosu(finans, defter, ['2026-11', '2026-12']));
  const satirlar = [['Gün', 'Kanal', 'Sipariş', 'Gelir', 'Kâr'], ...defter.map((r) => [r.gun, r.kanal, r.siparisNo, (r.kdvHaricGelir ?? 0) / 100, (r.netKar ?? 0) / 100])];
  const x = await olc('xlsxOlustur', () => fx.xlsxOlustur([{ ad: 'Satış defteri', satirlar }]));
  assert.ok(x.length > 100_000, 'dosya boyutu ' + x.length);
});
await test('QA04-HIZ-05', 'Pazaryeri aktarımı: 5.000 yeni sipariş (tek aktarım sınırı) 10.000 kayıtlı siparişle birleşir', async () => {
  const ayar = py.bosAyarlar(); ayar.kanallar.trendyol.stokBaslangic = '2026-01-01T00:00:00.000Z';
  const mevcut = new Map(pazar.filter((s) => s.kanal === 'trendyol').map((s) => [s.id, s]));
  const gelen = Array.from({ length: 5000 }, (_, i) => ({ kanal: 'trendyol', anahtar: String(8000000 + i), siparisNo: String(20000000 + i), paketNo: String(8000000 + i), tarih: '2026-12-04T10:00:00.000Z', hamDurum: 'Created',
    kalemler: [{ satirId: 's' + i, barkod: urunler[i % N].sku, ad: 'x', adet: 1, tutar: 100000, hamDurum: 'Created' }] }));
  const r = await olc('birlestir (5.000 yeni)', () => py.birlestir(gelen, mevcut, magaza, ayar, 'api', '2026-12-04T10:00:00.000Z'), 1);
  assert.equal(r.ozet.yeni, 5000);
});
await test('QA04-HIZ-06', 'Web stok ayrımı (10.000 sipariş) ve ürün araması (10.000 üründe tek arama ≤ 250 ms)', async () => {
  await olc('webAyrilanAdetleri', () => depo.webAyrilanAdetleri(web, Date.now(), []));
  // Vitrin araması gibi: arama metni ürün başına bir kez hazırlanır (scripts/arama.ts IstemciUrun.ara)
  const metinler = new Map(magaza.urunler.map((u) => [u, ar.urunAramaMetni(u)]));
  const sorgular = ['tencere', 'fissler 6', 'zwilling', 'qa-000123', 'düdüklü', 'tefal tava', 'genel', 'litre 3', 'ürün 9999', 'xyzbulunmaz'];
  // Tek arama (kullanıcının yazdığı her harf) ≤ 250 ms olmalı; 10 farklı sorgu ölçülür, en yavaşı sınırla karşılaştırılır
  let enYavas = 0;
  await olc('urunAra × 10 sorgu', () => { for (const q of sorgular) { const t = performance.now(); ar.urunAra(magaza.urunler, q, (u) => metinler.get(u) ?? ''); enYavas = Math.max(enYavas, performance.now() - t); } });
  console.log(`        en yavaş tek arama: ${Math.round(enYavas)} ms`);
  assert.ok(enYavas <= 250, `tek arama ${Math.round(enYavas)} ms > 250 ms`);
});

await test('QA06-HIZ-01', 'Arama puanı, Türkçe karakterler, birleşik kodlar ve eşit puan sırası korunur', () => {
  const urunler = ['fissler duduklu 602 410', 'duduklu fissler 602 410', 'kapak fissler', 'zwilling tava'];
  const ara = (q) => ar.urunAra(urunler, q, (u) => u);
  assert.deepEqual(ara('DÜDÜKLÜ FİSSLER'), urunler.slice(0, 2));
  assert.deepEqual(ara('602410'), urunler.slice(0, 2));
  assert.deepEqual(ara('zwiling'), [urunler[3]]);
  assert.deepEqual(ara('fissler tava'), []);
  assert.deepEqual(ara('® '), []);
  assert.equal(ar.aramaPuani('duduklu', 'du'), 3);
  assert.equal(ar.aramaPuani('duduklu', 'uklu'), 1);
});

console.log('\n  Ölçümler (ms): ' + olcumler.map((o) => `${o.ad}=${o.ms}`).join(' · '));
await bitir('qa04-hiz-10bin');
