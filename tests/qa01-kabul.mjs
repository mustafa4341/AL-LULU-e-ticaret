/**
 * AL LULU HOME — QA-01 (02.12.2026) kabul testleri.
 * QA-01-SAYISAL-TESTLER / QA-01-BULGULAR-VE-ONCELIKLER'deki başarısız senaryoları güncel veri modeliyle yeniden üretir.
 * Beklenen tutarlar platform kodundan bağımsız BigInt bölme + yarımda yukarı yuvarlama ile hesaplanır.
 * İzole çalışır: dış servis ortam değişkenleri silinir, finans kayıtları geçici bir klasöre yazılır.
 * Çalıştırma: node tests/qa01-kabul.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

for (const k of Object.keys(process.env)) {
  if (/^(SUPABASE|TRENDYOL|HEPSIBURADA|PAYTR|SMTP|CRON|ZAMANLAYICI|PAZARYERI|YONETIM|OTURUM|MUHASEBECI|VERCEL)/.test(k)) delete process.env[k];
}
const geciciKok = fs.mkdtempSync(path.join(os.tmpdir(), 'qa01-kabul-'));
process.env.VERI_KLASORU = geciciKok;
process.env.TZ = 'Europe/Istanbul';

const repoKoku = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(pathToFileURL(path.join(repoKoku, 'package.json')).href);
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const vite = await createServer({ root: repoKoku, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });

let gecen = 0;
let kalan = 0;
async function test(ad, fn) {
  try { await fn(); gecen++; console.log(`  PASS  ${ad}`); } catch (e) { kalan++; console.error(`  FAIL  ${ad}\n        → ${e.stack}`); }
}
/** Bağımsız kâhin: yarımda yukarı yuvarlamalı tam sayı bölme */
const rnd = (n, d) => { const neg = n < 0; const q = (BigInt(Math.abs(n)) * 2n + BigInt(d)) / (BigInt(d) * 2n); return Number(neg ? -q : q); };
const net = (brut, oran = 20) => rnd(brut * 100, 100 + oran);
const bp = (brut, oran) => rnd(brut * oran, 10000);

try {
  const F = await vite.ssrLoadModule('/src/lib/finans.ts');
  const D = await vite.ssrLoadModule('/src/lib/satisDefteri.ts');
  const O = await vite.ssrLoadModule('/src/lib/onMuhasebe.ts');
  const depo = await vite.ssrLoadModule('/src/lib/finansDepo.ts');
  const PY = await vite.ssrLoadModule('/src/lib/pazaryeri.ts');
  const TY = await vite.ssrLoadModule('/src/lib/trendyolFinans.ts');
  const SM = await vite.ssrLoadModule('/src/lib/siparisMerkezi.ts');
  const disari = await vite.ssrLoadModule('/src/lib/finansDisari.ts');
  const arsiv = await vite.ssrLoadModule('/src/lib/finansArsiv.ts');

  await test('Rapor filtresi eşit tarihleri kabul eder ve geçersiz kapsamı reddeder', () => {
    const secim = (query) => F.finansRaporSecimi(new URLSearchParams(query));
    for (const gun of ['2024-02-29', '2026-01-01', '2026-11-30', '2026-12-31']) {
      const sonuc = secim('baslangic=' + gun + '&bitis=' + gun + '&kanal=hepsiburada');
      assert.deepEqual(sonuc.hatalar, []);
      assert.equal(sonuc.bas, gun);
      assert.equal(sonuc.son, gun);
      assert.equal(sonuc.kanal, 'hepsiburada');
    }
    for (const query of [
      'baslangic=2026-12-01&bitis=2026-11-30',
      'baslangic=2026-02-29&bitis=2026-03-01',
      'baslangic=&bitis=2026-11-30',
      'baslangic=30/11/2026&bitis=2026-11-30',
      'kanal=gecersiz',
    ]) assert(secim(query).hatalar.length, query);
    const ters = secim('baslangic=2026-12-01&bitis=2026-11-30');
    assert.equal(ters.bas, '2026-12-01');
    assert.equal(ters.son, '2026-11-30');
  });

  const T = '2026-11-30T20:59:59.000Z'; // 30.11.2026 23:59:59 İstanbul
  const SONRA = '2026-11-30T21:00:00.000Z'; // 01.12.2026 00:00 İstanbul
  const magaza = { urunler: [{ id: 'u1', marka: 'QA', kisaAd: 'Sentetik', kategoriler: [] }, { id: 'u2', marka: 'QA', kisaAd: 'İkinci', kategoriler: [] }], setler: [] };
  const gecmisli = { u1: [{ an: '2025-01-01T00:00:00Z', maliyet: net(950000) }], u2: [{ an: '2025-01-01T00:00:00Z', maliyet: 5000 }] };
  const fin = (ek = {}) => F.FinansSema.parse({
    belgeler: [], giderler: [], trendyol: [], olaylar: [], hbAyar: { kargoFirmasi: 'aras' },
    hbUrunler: { u1: { kategori: 'elle', kdv: 20, desi: 3, maliyet: net(950000), oranBp: 360 }, u2: { kategori: 'elle', kdv: 10, desi: 1, maliyet: 5000, oranBp: 1000 } },
    maliyetGecmisi: gecmisli, ...ek,
  });
  const kalem = (tutar = 1350000, ek = {}) => ({ anahtar: 'k-qa', urunId: 'u1', ad: 'QA ürün', adet: 1, tutar, komisyonBp: 360, komisyonKaynagi: 'kanal', stok: 'dusuldu', dusulen: 1, eksik: 0, durum: 'teslim-edildi', ...ek });
  const py = ({ kalemler = [kalem()], kanal = 'trendyol', paketNo = 'qa-1', durum = 'teslim-edildi', tarih = T, gecmis = [] } = {}) =>
    ({ id: kanal + '-' + paketNo, kanal, siparisNo: 'QA01', paketNo, tarih, durum, hamDurum: '', toplam: kalemler.reduce((x, k) => x + k.tutar, 0), kalemler, kaynak: 'api', stokDisi: false, gecmis });
  const satir = (toplam, id = 'u1', adet = 1) => ({ id, tip: 'urun', ad: 'QA ürün', adet, toplam, birimFiyat: toplam / adet, indirim: 0, parcalar: [] });
  const web = ({ kalemler = [satir(120)], kargo = 0, durum = 'teslim-edildi', tarih = T, gecmis = [{ tarih: T, durum: 'odendi' }], ...ek } = {}) => {
    const urunlerToplami = kalemler.reduce((x, k) => x + k.toplam, 0);
    return { no: 'QA-WEB', token: 'sentetik', tarih, durum, musteri: { ad: 'QA', soyad: 'SENTETİK', tel: '0000000000' }, teslimat: { il: 'İstanbul', ilce: 'QA', adres: 'Sentetik' }, fatura: { tip: 'bireysel' }, kalemler, urunlerToplami, setIndirimi: 0, sepetIndirimi: 0, kampanyaIndirimi: 0, kargo, toplam: urunlerToplami + kargo, stokDusuldu: true, gecmis, ...ek };
  };
  const def = (f, pazaryeriSiparisleri = [], webSiparisleri = [], ek = {}) => D.satisDefteri({ finans: f, magaza, pazaryeriSiparisleri, webSiparisleri, kanalDurumuBul: () => 'canli', ...ek });
  const ekstre = (ek = {}) => ({ id: 'TY-QA01', tarih: '2026-11-30', brut: 1350000, indirim: 0, iade: 0, komisyon: 48600, hizmet: 1200, kargo: 12000, diger: 0, stopaj: 11250, ...ek });
  const tyHam = (id, transactionType, debt, credit, commissionAmount = 0, ek = {}) => ({ id, orderNumber: 'QA01', transactionDate: Date.parse(T), transactionType, debt, credit, commissionAmount, ...ek });

  // ─────────────── P0-01 Geçmiş alış maliyeti ───────────────
  await test('F07-A Tarihçe varsa satış anı maliyeti seçilir (eski satış eski, yeni satış yeni maliyet)', () => {
    const f = fin({ maliyetGecmisi: { u1: [{ an: '2025-01-01T00:00:00Z', maliyet: net(950000) }, { an: SONRA, maliyet: net(1050000) }] } });
    assert.deepEqual([def(f, [py()])[0].maliyet, def(f, [py({ tarih: SONRA })])[0].maliyet], [net(950000), net(1050000)]);
  });

  await test('F07-B Tarihçe yoksa güncel maliyet geçmişe uygulanmaz: maliyet eksik, kâr gösterilmez, ciro korunur', () => {
    const f = fin({ maliyetGecmisi: {} });
    assert.equal(F.maliyetBul(f, 'u1', Date.parse(T)).maliyet, undefined);
    const r = def(f, [py()], [], {})[0];
    assert.equal(r.durum, 'eksik');
    assert.equal(r.netKar, undefined);
    assert.equal(r.kdvHaricGelir, net(1350000), 'eksik satışın geliri cirodan kaybolmaz');
  });

  await test('P0-01 9.500 TL maliyetle gerçekleşen satış, güncel maliyet 10.500 TL yapılınca değişmez', () => {
    const f = fin({ maliyetGecmisi: { u1: [{ an: '2025-01-01T00:00:00Z', maliyet: net(950000) }] } });
    const once = def(f, [py()])[0];
    const eski = { u1: f.hbUrunler.u1.maliyet };
    f.hbUrunler.u1.maliyet = net(1050000);
    depo.gecmisleriIsle(f, eski, {});
    const sonra = def(f, [py()])[0];
    assert.equal(sonra.maliyet, net(950000));
    assert.equal(sonra.netKar, once.netKar);
    const son = f.maliyetGecmisi.u1.at(-1);
    assert.deepEqual([son.maliyet, son.oncekiMaliyet, son.kaynak], [net(1050000), net(950000), 'elle'], 'değişiklik izi: eski/yeni değer ve kaynak');
  });

  await test('P0-01 Eski sürümün belgesiz "2000-01-01" kaydı kanıt sayılmaz (yıllar öncesine taşınmaz)', () => {
    const f = fin({ maliyetGecmisi: { u1: [{ an: F.ESKI_MALIYET_BASLANGICI, maliyet: 100 }, { an: SONRA, maliyet: 200 }] } });
    assert.equal(F.maliyetBul(f, 'u1', Date.parse(T)).maliyet, undefined);
    assert.equal(F.maliyetBul(f, 'u1', Date.parse(SONRA) + 1).maliyet, 200);
  });

  await test('P0-01 Geçmişe dönük maliyet düzeltmesi gerekçeli ve izlenebilir; boş gerekçe ve ileri tarih reddedilir', async () => {
    const urunId = 'qa-duzeltme-urunu';
    await assert.rejects(() => depo.maliyetGecerlilikDuzelt(urunId, { gecerlilik: '2026-11-24', maliyet: 125000, gerekce: '' }), /gerekçe/i);
    await assert.rejects(() => depo.maliyetGecerlilikDuzelt(urunId, { gecerlilik: '2999-01-01', maliyet: 125000, gerekce: 'Gelecek tarih denemesi' }), /ileri/i);
    await depo.maliyetGecerlilikDuzelt(urunId, { gecerlilik: '2026-11-24', maliyet: 125000, gerekce: 'Veher e-Arşiv EAA2026000000019 (24.11.2026)', kaydeden: 'yonetici' });
    const f = await depo.finansOku();
    const k = f.maliyetGecmisi[urunId].at(-1);
    assert.deepEqual([k.kaynak, k.maliyet, k.oncekiMaliyet, k.kaydeden], ['duzeltme', 125000, null, 'yonetici']);
    assert.ok(k.gerekce.includes('EAA2026000000019') && k.kayitAni);
    assert.equal(F.maliyetBul(f, urunId, Date.parse('2026-11-25T10:00:00Z')).maliyet, 125000);
    assert.equal(F.maliyetBul(f, urunId, Date.parse('2026-11-23T10:00:00Z')).maliyet, undefined, 'geçerlilik tarihinden önceki satış eksik kalır');
  });

  // ─────────────── P0-02 Satış anı komisyonu ───────────────
  await test('F08-A Kalemde sabitlenmiş oran kullanılır (360 → 486 TL, 1500 → 2.025 TL)', () => {
    assert.deepEqual([def(fin(), [py()])[0].komisyon, def(fin(), [py({ kalemler: [kalem(1350000, { komisyonBp: 1500 })] })])[0].komisyon], [bp(1350000, 360), bp(1350000, 1500)]);
  });

  await test('F08-B Kalemde oran yoksa güncel oran (%3,6 → %15) eski siparişe uygulanmaz; komisyon eksik, ciro korunur', () => {
    const sonuc = [360, 1500].map((komisyonBp) => def(fin(), [py({ kalemler: [kalem(1350000, { komisyonBp: undefined, komisyonKaynagi: undefined })] })], [],
      { envanter: { kanallar: { trendyol: { urunler: { u1: { komisyonBp } }, ilanlar: {} }, hepsiburada: { urunler: {}, ilanlar: {} } } } })[0]);
    for (const r of sonuc) {
      assert.equal(r.durum, 'eksik');
      assert.equal(r.netKar, undefined);
      assert.equal(r.komisyon, 0);
      assert.equal(r.kdvHaricGelir, net(1350000));
      assert.match(r.not ?? '', /komisyon/i);
    }
    assert.deepEqual(sonuc[0], sonuc[1], 'güncel oran değişince eski satış değişmez');
  });

  await test('P0-02 Aktarımda oran sabitleme: kanal oranı > taze siparişte ürün oranı; eski siparişe ürün oranı yazılmaz; sabit oran sonradan değişmez', () => {
    const urun = { id: 'u1', ad: 'QA', stok: 10, sku: 'QA-1', barkod: '8690000000001', durum: 'yayinda' };
    const m = { urunler: [urun] };
    const ayar = PY.bosAyarlar();
    ayar.eslesmeler['8690000000001'] = 'u1';
    ayar.kanallar.trendyol.stokBaslangic = '2026-01-01T00:00:00.000Z';
    ayar.kanallar.trendyol.urunler.u1 = { komisyonBp: 360 };
    const gelen = (siparisNo, tarih, ek = {}) => [{ kanal: 'trendyol', anahtar: 'P' + siparisNo, siparisNo, paketNo: 'P' + siparisNo, tarih, hamDurum: 'Created', durum: 'yeni', toplam: 1350000,
      kalemler: [{ anahtar: 'K1', ad: 'QA', adet: 1, barkod: '8690000000001', tutar: 1350000, durum: 'yeni', hamDurum: 'Created', ...ek }] }];
    const taze = PY.birlestir(gelen('1', '2026-11-30T10:00:00Z'), new Map(), m, ayar, 'api', '2026-11-30T10:05:00.000Z', new Map(), new Map(), false).kayitlar[0].kalemler[0];
    assert.deepEqual([taze.komisyonBp, taze.komisyonKaynagi], [360, 'urun-orani']);
    const eski = PY.birlestir(gelen('2', '2026-11-01T10:00:00Z'), new Map(), m, ayar, 'api', '2026-11-30T10:05:00.000Z', new Map(), new Map(), false).kayitlar[0].kalemler[0];
    assert.equal(eski.komisyonBp, undefined, '30 gün önceki siparişe bugünkü oran yazılmaz');
    const kanaldan = PY.birlestir(gelen('3', '2026-11-01T10:00:00Z', { komisyonBp: 1150 }), new Map(), m, ayar, 'api', '2026-11-30T10:05:00.000Z', new Map(), new Map(), false).kayitlar[0];
    assert.deepEqual([kanaldan.kalemler[0].komisyonBp, kanaldan.kalemler[0].komisyonKaynagi], [1150, 'kanal']);
    // Oran sonradan %15 olsa da kayıtlı sipariş yeniden aktarılınca sabit oran korunur
    ayar.kanallar.trendyol.urunler.u1.komisyonBp = 1500;
    const mevcut = new Map([[kanaldan.id, kanaldan]]);
    const r = PY.birlestir(gelen('3', '2026-11-01T10:00:00Z'), mevcut, m, ayar, 'api', '2026-12-02T10:00:00.000Z', new Map([['trendyol:3', [kanaldan]]]), new Map(), false);
    const tekrar = r.kayitlar.find((x) => x.id === kanaldan.id) ?? mevcut.get(kanaldan.id);
    assert.equal(tekrar.kalemler[0].komisyonBp, 1150);
    assert.equal(tekrar.kalemler[0].komisyonKaynagi, 'kanal');
  });

  await test('P0-02 Hepsiburada: güncel oran/kategori önerisi geçmişe uygulanmaz; oran geçmişi satış anına göre seçilir', () => {
    const f = fin({ komisyonGecmisi: { u1: [{ an: '2026-11-15T00:00:00Z', oranBp: 1200 }, { an: '2026-12-01T00:00:00Z', oranBp: 1800 }] } });
    assert.equal(F.hbKomisyonBul(f, 'u1', Date.parse('2026-11-10T00:00:00Z')), undefined);
    assert.equal(F.hbKomisyonBul(f, 'u1', Date.parse('2026-11-20T00:00:00Z')), 1200);
    assert.equal(F.hbKomisyonBul(f, 'u1', Date.parse('2026-12-02T00:00:00Z')), 1800);
    const once = def(f, [py({ kanal: 'hepsiburada', tarih: '2026-11-10T09:00:00Z', kalemler: [kalem(1350000, { komisyonBp: undefined })] })])[0];
    assert.equal(once.durum, 'eksik', 'oran kaydından önceki HB satışı güncel oranla hesaplanmaz');
    assert.equal(once.kdvHaricGelir, net(1350000));
    const arada = def(f, [py({ kanal: 'hepsiburada', tarih: '2026-11-20T09:00:00Z', kalemler: [kalem(1350000, { komisyonBp: undefined })] })])[0];
    assert.equal(arada.komisyon, bp(1350000, 1200) + rnd(bp(1350000, 1200) * 20, 100));
    // Oran değişikliği kayda geçer (ürün ayarı kaydedilince)
    const g = fin();
    g.hbUrunler.u1.oranBp = 1500;
    depo.gecmisleriIsle(g, {}, { u1: 360 });
    assert.equal(g.komisyonGecmisi.u1.at(-1).oranBp, 1500);
  });

  // ─────────────── P0-03 Eksik satışların kapsamı ───────────────
  await test('F11-DÖKÜM Döküm toplamı tutar: gelir − eksik satış geliri − maliyet − kesinti = ürün satış kârı (fark 0)', () => {
    const f = fin({ trendyol: [ekstre()] });
    const r = def(f, [py({ kalemler: [kalem(675000), kalem(675000, { urunId: 'eksik' })] })]);
    const g = D.defterToplami(r);
    assert.equal(g.kdvHaricGelir - g.eksikGelir - g.karliMaliyet - g.karliKesinti - g.netKar, 0);
    assert.equal(g.karliGelir - g.karliMaliyet - g.karliKesinti, g.netKar, 'kârı hesaplanabilen kapsam kendi içinde tutar');
    assert.equal(g.kdvHaricGelir, g.karliGelir + g.eksikGelir, 'toplam ciro = hesaplanabilen + hesaplanamayan');
    assert.equal(g.eksikSatir, 1);
  });

  // ─────────────── P0-05 Mükerrer gider ───────────────
  await test('P0-05 Aynı gider: 2 eşzamanlı + 10 tekrar istek tek kayıt; farklı anahtarla eşit tutarlı gider ayrı kayıt; aynı anahtar farklı içerik reddedilir', async () => {
    const anahtar = '7b0f2c1e-1111-4a2b-9c3d-000000000001';
    const girdi = { tarih: '2026-12-01', tutar: 1250, kategori: 'paket', not: 'QA koli' };
    const [a, b] = await Promise.all([depo.giderEkle(girdi, undefined, anahtar), depo.giderEkle(girdi, undefined, anahtar)]);
    for (let i = 0; i < 10; i++) await depo.giderEkle(girdi, undefined, anahtar);
    let f = await depo.finansOku();
    assert.equal(f.giderler.filter((g) => g.not === 'QA koli').length, 1);
    assert.equal(a.id, b.id);
    await depo.giderEkle(girdi, undefined, '7b0f2c1e-1111-4a2b-9c3d-000000000002');
    f = await depo.finansOku();
    assert.equal(f.giderler.filter((g) => g.not === 'QA koli').length, 2, 'iki gerçek 12,50 TL gider engellenmez');
    await assert.rejects(() => depo.giderEkle({ ...girdi, tutar: 9999 }, undefined, anahtar), /başka bir gider/);
    await assert.rejects(() => depo.giderEkle(girdi, undefined, 'gecersiz'), /anahtar/);
  });

  // ─────────────── P0-06 Trendyol hareketlerinin işaret ve türü ───────────────
  await test('TY-KESİNTİ-İADE 120 TL kesinti alacağı elenmez: kargo −120 TL', () => {
    assert.equal(TY.trendyolEkstreSatirlari([], [tyHam('cor', 'DeductionInvoices', 0, 120, 0, { description: 'Kargo' })]).satirlar[0]?.kargo, -12000);
  });
  await test('TY-KOMİSYON-DÜZELTME 12 TL komisyon alacağı komisyonu −12 TL yapar', () => {
    assert.equal(TY.trendyolEkstreSatirlari([tyHam('adjust', 'CommissionPositive', 0, 12)], []).satirlar[0].komisyon, -1200);
  });
  await test('TY-KESİNTİ-BAĞ Sipariş numaralı geç kargo faturası siparişin satırına bağlanır, kargo kesinleşir', () => {
    const e = TY.trendyolEkstreSatirlari([tyHam('sale', 'Sale', 0, 13500, 486, { sellerRevenue: 13014 })], [tyHam('late', 'DeductionInvoices', 120, 0, 0, { description: 'Kargo' })]);
    assert.deepEqual(e.satirlar.map((x) => x.id), ['TY-QA01']);
    assert.equal(e.satirlar[0].kargo, 12000);
    const r = def(fin({ trendyol: e.satirlar }), [py()])[0];
    assert.equal(r.kargoTahmini, undefined, 'gerçek kargo faturası gelince tarife tahmini kullanılmaz');
    assert.equal(r.kargo, 12000);
  });
  await test('TY-İADE-İŞARET İade: iade 30 TL, komisyon −108 TL', () => {
    const r = TY.trendyolEkstreSatirlari([tyHam('r', 'Return', 30, 0, 108)], []).satirlar[0];
    assert.deepEqual([r.iade, r.komisyon], [3000, -10800]);
  });
  await test('P0-06 Tanınmayan / mutabakat / yabancı para hareketi silinmez, toplama da girmez; ödeme emri bir kez sayılır', () => {
    const e = TY.trendyolEkstreSatirlari([], [
      tyHam('x1', 'YeniTurBilinmiyor', 50, 0),
      tyHam('p1', 'PaymentOrder', 0, 12769.5, 0, { paymentOrderId: 'PO-1' }),
      tyHam('p2', 'PaymentOrder', 0, 12769.5, 0, { paymentOrderId: 'PO-1', id: 'p1' }),
      // Gerçek biçim: otherfinancials'ta siparişsiz, GİB serili belge numaralı dönem faturası (STAB-01 Paket 2 doğrulaması)
      tyHam('DCA2026000582056', 'CommissionAgreementInvoice', 486, 0, 0, { orderNumber: undefined }),
      tyHam('fx', 'DeliveryFee', 10, 0, 0, { currency: 'EUR' }),
    ]);
    assert.equal(e.satirlar.length, 0);
    assert.deepEqual(e.bekleyen.map((p) => p.kaynak.durum).sort(), ['mutabakat', 'mutabakat', 'siniflandirilmadi', 'siniflandirilmadi']);
    assert.equal(e.odenen, 1276950);
  });
  await test('STAB-01 P2 Belge numarasız ya da siparişe bağlı komisyon faturası doğrulanmaz: inceleme bekler, toplama girmez', () => {
    const e = TY.trendyolEkstreSatirlari([], [
      tyHam('c-sip', 'CommissionAgreementInvoice', 486, 0),
      tyHam('c-nosuz', 'Komisyon Faturası', 127.6, 0, 0, { orderNumber: undefined }),
      tyHam('DCA2026000591897', 'Komisyon Faturası', 127.6, 0, 0, { orderNumber: undefined }),
    ]);
    assert.equal(e.satirlar.length, 0);
    assert.deepEqual(e.bekleyen.map((p) => [p.kaynak.id, p.kaynak.durum]).sort(), [
      ['DCA2026000591897', 'mutabakat'], ['c-nosuz', 'siniflandirilmadi'], ['c-sip', 'siniflandirilmadi'],
    ]);
  });
  await test('P0-06 Kayıtta eski "TY-K-" kopyası silinir; bekleyen hareketler kanıt olarak saklanır', async () => {
    await depo.trendyolKaydet([{ id: 'TY-K-late2', tarih: '2026-11-30', brut: 0, indirim: 0, iade: 0, komisyon: 0, hizmet: 0, kargo: 12000, diger: 0 }]);
    const e = TY.trendyolEkstreSatirlari([], [tyHam('late2', 'DeductionInvoices', 120, 0, 0, { description: 'Kargo' }), tyHam('x9', 'BilinmeyenTur', 1, 0)]);
    await depo.trendyolKaydet(e.satirlar, e.bekleyen);
    const f = await depo.finansOku();
    assert.ok(!f.trendyol.some((x) => x.id === 'TY-K-late2'), 'aynı kesinti iki kez düşülmez');
    assert.equal(f.trendyol.find((x) => x.id === 'TY-QA01').kargo, 12000);
    assert.equal(f.trendyolBekleyen.x9.kaynak.durum, 'siniflandirilmadi');
  });

  // ─────────────── P0-08 Reklam avansı ───────────────
  await test('F18 1.000 TL reklam bakiyesi + 300 TL bakiyeden harcama: gider 300, nakit çıkışı 1.000, kullanılmamış avans 700', () => {
    const g = (id, kategori, tutar, ek = {}) => ({ id, tarih: '2026-11-30', olusturma: T, kategori, not: 'QA reklam', tutar, ...ek });
    const giderler = [g('00000000-0000-4000-8000-0000000000a1', 'reklam-bakiye', 100000), g('00000000-0000-4000-8000-0000000000a2', 'reklam', 30000, { odeme: 'reklam-bakiyesi' })];
    assert.equal(D.faaliyetOzeti([], giderler, '2026-11-30', '2026-11-30').faaliyetGideri, 30000);
    const f = fin({ giderler });
    const ozet = O.gunSonu(O.ceteleHareketleri(f, [], '2026-11-30', '2026-11-30'), []);
    assert.equal(ozet.nakitCikis, 100000);
    assert.equal(ozet.gider, 30000);
    assert.deepEqual(O.reklamAvansi(giderler), { yuklenen: 100000, harcanan: 30000, kalan: 70000 });
  });

  // ─────────────── P1-02 İade dönemi ───────────────
  await test('TY-GEÇ-İADE-DÖNEM 30 Kasım satışı Kasım’da kalır; 1 Aralık iadesi Aralık’ta ters kayıt + zarar olarak görünür', () => {
    const f = fin({ trendyol: [ekstre({ iade: 1350000, komisyon: 6000, kargo: 24000, hizmet: 0, stopaj: 0 })] });
    const iade = py({ durum: 'iade', kalemler: [kalem(1350000, { durum: 'iade', stok: 'geri-alindi' })], gecmis: [{ durum: 'iade', tarih: SONRA }] });
    const kasim = def(f, [iade], [], { bas: '2026-11-30', son: '2026-11-30' });
    const aralik = def(f, [iade], [], { bas: '2026-12-01', son: '2026-12-01' });
    assert.deepEqual(kasim.map((r) => r.tur), ['satis'], 'orijinal satış silinmez');
    assert.deepEqual(aralik.map((r) => r.tur).sort(), ['iade', 'iade-kaybi']);
    const tum = def(f, [iade]);
    assert.equal(tum.reduce((t, r) => t + r.adet, 0), 0);
    assert.equal(D.defterToplami(tum).netKar, -(rnd(30000 * 100, 120)), 'toplam etki: geri alınmayan kargo + komisyon farkı');
    // KDV: satış ayında hesaplanan KDV, iade ayında düşer
    const kdv = O.kdvTablosu(f, tum, ['2026-11', '2026-12']);
    assert.equal(kdv[0].hesaplananDefter + kdv[1].hesaplananDefter, 0);
  });

  await test('P1-02 Kargolanmış web siparişi iade: satış ödeme gününde, ters kayıt ve kargo zararı iade gününde', () => {
    const f = fin();
    const s = web({ kalemler: [satir(1350, 'u1')], durum: 'iptal', kargoTakip: 'X1', gecmis: [{ tarih: T, durum: 'odendi' }, { tarih: T, durum: 'kargoda' }, { tarih: SONRA, durum: 'iptal' }] });
    const rows = def(f, [], [s]);
    assert.deepEqual(rows.map((r) => [r.tur, r.gun]).sort(), [['iade', '2026-12-01'], ['iade-kaybi', '2026-12-01'], ['satis', '2026-11-30']]);
    assert.equal(rows.reduce((t, r) => t + r.musteriOdedigi, 0), 0);
  });

  await test('Tüm kanallar muhasebe dosyası gerçek siparişi içerir, açık SIT kaydını dışarıda tutar', () => {
    const gercek = { ...py({ kanal: 'hepsiburada', paketNo: 'qa-hb-gercek' }), ortam: 'canli', siparisNo: 'QA-HB-GERCEK' };
    const sit = { ...py({ kanal: 'hepsiburada', paketNo: 'qa-hb-sit' }), ortam: 'test', siparisNo: 'QA-HB-SIT' };
    const tablolar = disari.muhasebeTablolari(fin(), [], '2026-11-01', '2026-11-30', [gercek, sit]);
    const pazar = tablolar.find((x) => x.kod === 'pazaryeri').satirlar;
    assert(pazar.some((s) => s.includes('QA-HB-GERCEK')));
    assert(!pazar.some((s) => s.includes('QA-HB-SIT')));
    assert.equal(pazar.length, 2);
  });

  await test('Maliyeti eksik tek satışın aylık kârı Excel’de boş, satış geliri dolu kalır', () => {
    const f = fin({ maliyetGecmisi: {} });
    const w = web();
    const d = def(f, [], [w]);
    const t = disari.muhasebeTablolari(f, [w], '2026-11-01', '2026-11-30', [], d);
    const aylik = t.find((x) => x.kod === 'aylik').satirlar;
    assert(aylik[1][aylik[0].indexOf('Müşterinin ödediği (TL, KDV dahil)')] > 0);
    assert.equal(aylik[1][aylik[0].indexOf('Ürün satış kârı (TL)')], '');
    assert.equal(aylik[1][aylik[0].indexOf('Faaliyet kârı (TL)')], '');
  });

  // ─────────────── P1-03 Kanal filtresi ───────────────
  await test('P1-03 Kanal seçili muhasebe dosyası yalnız o kanalı içerir; genel giderler kanala dağıtılmaz', () => {
    const f = fin({ trendyol: [ekstre()], giderler: [{ id: '00000000-0000-4000-8000-0000000000b1', tarih: '2026-11-30', olusturma: T, kategori: 'reklam', not: 'QA', tutar: 30000 }] });
    const d = def(f, [py()], [web()], { kanal: 'trendyol' });
    assert.ok(d.every((r) => r.kanal === 'trendyol'));
    const t = disari.muhasebeTablolari(f, [web()], '2026-11-01', '2026-11-30', [py()], d, undefined, 'trendyol');
    assert.deepEqual(t.map((x) => x.kod), ['kapsam', 'aylik', 'satis-defteri', 'urun-karliligi', 'trendyol']);
    const aylik = t.find((x) => x.kod === 'aylik').satirlar;
    assert.equal(aylik[1][aylik[0].indexOf('Faaliyet kârı (TL)')], '', 'kanal dosyasında faaliyet kârı hesaplanmaz');
    const tum = disari.muhasebeTablolari(f, [web()], '2026-11-01', '2026-11-30', [py()], def(f, [py()], [web()]));
    assert.ok(tum.some((x) => x.kod === 'giderler') && !tum.some((x) => x.kod === 'kapsam'));
  });

  // ─────────────── P1-06 POS komisyonu ───────────────
  await test('P1-06 Kartlı web satışında PayTR oranı bilinmiyorsa 0 sayılmaz (kâr eksik); oran girilince düşülür; kartsız satışta POS yok', () => {
    const kartli = web({ paytr: { sonuc: 'odendi', test: false } });
    const yok = SM.webKazancHesapla(kartli, fin(), () => 20, 'aras', false);
    assert.equal(yok.komisyon, undefined);
    assert.equal(yok.tahminiNetKar, undefined);
    assert.match(yok.eksikNeden ?? '', /PayTR/);
    const var_ = SM.webKazancHesapla(kartli, fin({ onMuhasebe: { posOranBp: 300 } }), () => 20, 'aras', false);
    assert.equal(var_.komisyon, 360);
    assert.equal(SM.webKazancHesapla(web(), fin(), () => 20, 'aras', false).komisyon, 0);
  });

  // ─────────────── P1-08 CSV güvenliği ───────────────
  await test('P1-08 CSV: formül önekli metinler etkisizleştirilir, sayısal mali veri bozulmaz', () => {
    const s = arsiv.csvOlustur([['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\t=x', ' =y', 'normal'], [-5, 12.5, 0, 1, 2, 3, 4]]).toString('utf8');
    for (const tehlikeli of ['"=1+1"', '"+SUM(A1)"', '"-2+3"', '"@cmd"', '"\t=x"', '" =y"']) assert.ok(!s.includes(tehlikeli), tehlikeli);
    assert.ok(s.includes(`"'=1+1"`) && s.includes('"normal"'));
    assert.ok(s.includes('"-5"') && s.includes('"12,5"'), 'sayılar olduğu gibi');
  });

  // ─────────────── P1-02 / T11 Kısmi iade ───────────────
  await test('P1-02 / T11 3 adet satılan kalemin 1 adedi sonraki gün iade edilirse net satış 2 adet olur ve döküm tutar', () => {
    const f = fin();
    const s = web({
      kalemler: [{ ...satir(3000, 'u1', 3), iadeAdet: 1, iadeTarihi: SONRA }],
      sepetIndirimi: 300,
    });
    const kasim = def(f, [], [s], { bas: '2026-11-30', son: '2026-11-30' });
    const aralik = def(f, [], [s], { bas: '2026-12-01', son: '2026-12-01' });
    assert.equal(kasim[0].adet, 3, 'satış gününde 3 adet korunur');
    assert.equal(aralik[0].adet, -1, 'iade gününde −1 adet ters kayıt');
    const tum = def(f, [], [s]);
    const top = D.defterToplami(tum);
    assert.equal(top.adet, 2, 'net satış miktarı 2 adet');
    assert.equal(top.kdvHaricGelir - top.eksikGelir - top.karliMaliyet - top.karliKesinti - top.netKar, 0, 'döküm farkı 0');
  });

  // ─────────────── P1-04 / T19 Eksik API sayfası ───────────────
  await test('P1-04 / T19 Trendyol 3 sayfa bildirip 2. sayfa boş dönerse çekim "tam" sayılmaz', async () => {
    const tyApi = await vite.ssrLoadModule('/src/lib/trendyolApi.ts');
    const eskiFetch = globalThis.fetch;
    process.env.TRENDYOL_SATICI_ID = '999999';
    process.env.TRENDYOL_API_KEY = 'qa-key';
    process.env.TRENDYOL_API_SECRET = 'qa-secret';
    process.env.TRENDYOL_ORTAM = 'stage'; // QA-02: ortam açıkça yazılmadan API çağrısı yapılmaz
    let cagri = 0;
    globalThis.fetch = async () => {
      const sayfa = cagri++;
      const govde = sayfa === 0
        ? { totalPages: 3, totalElements: 250, content: [{ id: 'c1', title: 'QA', variants: [{ barcode: '8690000000001', salePrice: 1000, commission: 12 }] }] }
        : { totalPages: 3, totalElements: 250, content: [] };
      return new Response(JSON.stringify(govde), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    try {
      const r = await tyApi.tyOnayliIceriklerOzetli();
      assert.equal(r.cekim.tam, false, 'eksik sayfa tam başarı sayılmaz');
      assert.equal(r.cekim.beklenenSayfa, 3);
      assert.equal(r.cekim.cekilenSayfa, 2);
      assert.match(r.cekim.neden ?? '', /boş geldi/);
    } finally {
      globalThis.fetch = eskiFetch;
      delete process.env.TRENDYOL_SATICI_ID;
      delete process.env.TRENDYOL_API_KEY;
      delete process.env.TRENDYOL_API_SECRET;
      delete process.env.TRENDYOL_ORTAM;
    }
  });

  // ─────────────── P1-07 Kargo tarife, desi ve geçerlilik kaynağı ───────────────
  await test('P1-07 Desi boşsa sessizce 3 desi varsayılmaz; tarife tarihi öncesi ekstresiz satış eksik kalır; gerçek ekstre kargosu ikame eder', () => {
    const fDesisiz = fin();
    delete fDesisiz.hbUrunler.u1.desi;
    const desisizWeb = def(fDesisiz, [], [web()])[0];
    assert.equal(desisizWeb.durum, 'eksik', 'desi yoksa tahmini kargo uydurulmaz');
    assert.equal(desisizWeb.netKar, undefined);
    assert.equal(desisizWeb.kdvHaricGelir, net(12000), 'ciro korunur');
    assert.match(desisizWeb.not ?? '', /desi/i);

    // Gerçek ekstre kargosu varsa desi eksik olsa da kâr kesinleşir
    const ekstreli = def(fin({ trendyol: [ekstre()], hbUrunler: { u1: { kategori: 'elle', kdv: 20, maliyet: net(950000), oranBp: 360 } } }), [py()])[0];
    assert.equal(ekstreli.durum, 'kesin');
    assert.equal(ekstreli.kargo, 12000);

    // Tarife tarihinden önceki ekstresiz satışta güncel kargo tablosu uygulanmaz (DHL: resmî tablo 13.07.2026'dan beri)
    const eskiTarihli = def(fin(), [py({ tarih: '2026-07-01T10:00:00Z' })])[0];
    assert.equal(eskiTarihli.durum, 'eksik');
    assert.match(eskiTarihli.not ?? '', /2026-10-05|05\.10\.2026|13\.07\.2026/);

    // Kanal bazlı kargo firması ayarı (web dhl, TY aras) ayrı çalışır
    const fKanalKargo = fin({ onMuhasebe: { webKargoFirmasi: 'dhl', tyKargoFirmasi: 'aras' } });
    assert.notEqual(def(fKanalKargo, [], [web()])[0].kargo, def(fin(), [], [web()])[0].kargo);
  });

  // ─────────────── P1-10 Vergi KDV ayrımı ve devir ───────────────
  await test('P1-10 Tahmini kargo/komisyon KDV’si resmî indirilecek KDV’ye katılmaz; ekstre gelince katılır; başlangıç devri taşınır', () => {
    const fTahmini = fin({ onMuhasebe: { devredenKdvBaslangic: 10000 } });
    const dTahmini = def(fTahmini, [py()]);
    const [k1] = O.kdvTablosu(fTahmini, dTahmini, ['2026-11']);
    assert.equal(k1.indirilecekKesinti, 0, 'henüz ekstresi gelmeyen tahmini kesinti KDV resmî indirime girmez');
    assert.ok(k1.tahminiKesintiKdv > 0, 'tahmini kesinti KDV ayrı izlenir');
    assert.equal(k1.devreden, 10000, 'sistem öncesi devreden KDV taşınır');

    const fKesin = fin({ trendyol: [ekstre()] });
    const dKesin = def(fKesin, [py()]);
    const [k2] = O.kdvTablosu(fKesin, dKesin, ['2026-11']);
    assert.ok(k2.indirilecekKesinti > 0, 'ekstrede kesinleşen kesinti KDV indirime girer');
    assert.equal(k2.tahminiKesintiKdv, 0);
  });

  // ─────────────── P2-01 XLSX tarih ve yüzde hücre türleri ───────────────
  await test('P2-01 XLSX: ISO gün gerçek Excel tarihi (s="9"), marj sütunu gerçek oran (s="8") olarak yazılır', () => {
    const xlsx = disari.xlsxOlustur([{ ad: 'Test', satirlar: [['Tarih', 'Kâr marjı (%)', 'Tutar (TL)'], ['2026-11-30', 46.6, 1250.5]] }]).toString('latin1');
    assert.ok(xlsx.includes('s="9"><v>46356</v></c>'), '2026-11-30 Excel seri günü (46356) olarak yazılır');
    assert.ok(xlsx.includes('s="8"><v>0.466</v></c>'), '%46,6 oranı 0.466 olarak yazılır');
  });

  // ─────────────── P2-03 Fatura düzeltme ve iptal izi ───────────────
  await test('P2-03 Fatura numara değişikliği ve iptali önceki değeri, nedeni ve kaydedeni saklar; nedensiz numara değişimi reddedilir', async () => {
    const { kayit } = await depo.faturaKaydet({
      no: 'GIB2026000000001', tarih: '2026-11-30', kanal: 'web', siparisNo: 'QA-WEB', kayit: 'QA-WEB',
      alici: 'Sentetik Alıcı', matrah: 10000, kdv: 2000, toplam: 12000,
    });
    await assert.rejects(() => depo.faturaGuncelle(kayit.id, (x) => { x.no = 'GIB2026000000002'; }), /neden/i);
    await depo.faturaGuncelle(kayit.id, (x) => { x.no = 'GIB2026000000002'; }, { neden: 'Numara sehven yanlış girildi', kaydeden: 'yonetici' });
    await depo.faturaGuncelle(kayit.id, (x) => { x.iptal = true; }, { neden: 'Müşteri iade etti', kaydeden: 'yonetici' });
    const guncel = (await depo.finansOku()).faturalar.find((x) => x.id === kayit.id);
    assert.equal(guncel.duzeltmeler.length, 2);
    assert.deepEqual([guncel.duzeltmeler[0].alan, guncel.duzeltmeler[0].eski, guncel.duzeltmeler[0].yeni, guncel.duzeltmeler[0].kaydeden], ['no', 'GIB2026000000001', 'GIB2026000000002', 'yonetici']);
    assert.deepEqual([guncel.duzeltmeler[1].alan, guncel.duzeltmeler[1].yeni], ['iptal', 'iptal']);
  });

  console.log(`\nSonuç: ${gecen} geçti, ${kalan} başarısız.`);
  if (kalan > 0) process.exitCode = 1;
} finally {
  await vite.close();
  fs.rmSync(geciciKok, { recursive: true, force: true });
}
