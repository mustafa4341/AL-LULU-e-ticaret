/**
 * AL LULU HOME — 03.12.2026 maliyet, kargo ve paketleme denetimi kabul testleri.
 * Referans: 3'lü zigon sehpa, Trendyol, %4,4 komisyon, KDV %10, alış 681,82 TL (KDV hariç), 24 desi DHL, paketleme 80 TL.
 * Dış ağa çıkmaz, canlı veriye dokunmaz. Çalıştırma: node tests/maliyet-kargo-paketleme.mjs
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

for (const k of Object.keys(process.env)) {
  if (/^(SUPABASE|TRENDYOL|HEPSIBURADA|PAYTR|SMTP|CRON|ZAMANLAYICI|PAZARYERI)_/.test(k)) delete process.env[k];
}
const kok = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(pathToFileURL(path.join(kok, 'package.json')).href);
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const vite = await createServer({ root: kok, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });

let gecen = 0; let kalan = 0;
async function test(ad, fn) {
  try { await fn(); gecen++; console.log(`  PASS  ${ad}`); } catch (e) { kalan++; console.error(`  FAIL  ${ad}\n        → ${e.stack}`); }
}

try {
  const F = await vite.ssrLoadModule('/src/lib/finans.ts');
  const D = await vite.ssrLoadModule('/src/lib/satisDefteri.ts');
  const O = await vite.ssrLoadModule('/src/lib/onMuhasebe.ts');
  const T = await vite.ssrLoadModule('/src/lib/kargoTarife.ts');
  const K = await vite.ssrLoadModule('/src/lib/tyKargoFatura.ts');
  const P = await vite.ssrLoadModule('/src/lib/paketleme.ts');
  const H = await vite.ssrLoadModule('/src/lib/hepsiburadaTarife.ts');
  const { alisGosterimi, kdvliAlis } = await vite.ssrLoadModule('/src/lib/alisGosterimi.ts');

  await test('Alış görünümü: eksik tutar, sıfır KDV ve kuruş yuvarlaması', () => {
    assert.equal(kdvliAlis(undefined, 20), undefined);
    assert.equal(kdvliAlis(10000, undefined), undefined);
    assert.equal(kdvliAlis(0, 20), 0);
    assert.equal(kdvliAlis(10001, 0), 10001);
    assert.equal(kdvliAlis(10005, 10), 11006);
  });
  await test('Geçmiş satışta kendi alış faturası kullanılır, güncel KDV geçmişe taşınmaz', () => {
    const f = {
      hbUrunler: { u: { maliyet: 15000, kdv: 20 } },
      maliyetGecmisi: { u: [
        { an: '2025-06-01', kaynak: 'elle', maliyet: 15000 },
        { an: '2025-01-01', kaynak: 'alis', belgeId: 'a', maliyet: 10000 },
      ] },
      alisFaturalari: [{ id: 'a', durum: 'onayli', maliyeteIslendi: true,
        kalemler: [{ urunId: 'u', kdvOrani: 10 }, { urunId: 'b', kdvOrani: 0 }] }],
    };
    const satis = { an: Date.parse('2025-03-01'), net: 20000 };
    assert.equal(alisGosterimi(f, 'u', satis).dahil, 22000);
    assert.equal(alisGosterimi(f, 'u').dahil, 18000);
    assert.equal(alisGosterimi(f, 'u').tahmini, true);
    assert.equal(alisGosterimi(f, 'u', { ...satis, an: Date.parse('2024-10-01') }).dahil, undefined);
    f.alisFaturalari[0].durum = 'iptal';
    assert.equal(alisGosterimi(f, 'u', satis).dahil, undefined);
    f.alisFaturalari[0].durum = 'onayli';
    f.alisFaturalari[0].kalemler[1].urunId = 'u';
    assert.equal(alisGosterimi(f, 'u', satis).dahil, undefined);
  });

  const magaza = { urunler: [{ id: 'z1', marka: 'Genel', kisaAd: 'Zigon', kategoriler: [], sku: 'ALH-ZIG-5234-CVZ' }, { id: 'u2', marka: 'Tefal', kisaAd: 'Tava', kategoriler: [] }], setler: [] };
  const finansYap = (ek = {}, urunEk = {}) => F.FinansSema.parse({
    belgeler: [], giderler: [], trendyol: [], olaylar: [],
    maliyetGecmisi: { z1: [{ an: '2026-01-01T00:00:00Z', maliyet: 68182 }], u2: [{ an: '2026-01-01T00:00:00Z', maliyet: 100000 }] },
    hbUrunler: {
      z1: { kategori: 'elle', desi: 24, kdv: 10, maliyet: 68182, paketleme: 8000, ...urunEk },
      u2: { kategori: 'elle', desi: 4, kdv: 20, maliyet: 100000, paketleme: 3000 },
    },
    ...ek,
  });
  const tySiparis = (siparisNo, tarih, tutar, ek = {}, durum = 'teslim-edildi') => ({
    id: 'trendyol-' + siparisNo, kanal: 'trendyol', siparisNo, tarih, durum, hamDurum: '', toplam: tutar, kargoFirma: 'DHL eCommerce Marketplace',
    kalemler: [{ anahtar: 'k0', urunId: 'z1', ad: 'Zigon', adet: 1, tutar, komisyonBp: 440, kdvOrani: 10, stok: 'dusuldu', dusulen: 1, eksik: 0, durum }],
    kaynak: 'api', stokDisi: false, ilkAktarim: tarih, sonAktarim: tarih, gecmis: [], ...ek,
  });
  const defter = (finans, pazaryeriSiparisleri) => D.satisDefteri({ webSiparisleri: [], pazaryeriSiparisleri, magaza, finans, kanalDurumuBul: () => 'canli' });

  // ───────── Tarife ─────────
  await test('Trendyol DHL tarifesi: 24 desi 437,99 TL KDV hariç (525,59 dahil); HB belgesindeki DHL 440,99 TL ayrı kalır', () => {
    const t = T.kargoTahmini({ kanal: 'trendyol', firma: 'DHL eCommerce Marketplace', desi: 24, gun: '2026-12-02' });
    assert.equal(t.net, 43799);
    assert.equal(Math.round(t.net * 1.2), 52559);
    assert.equal(t.dogrulandi, true, 'DHL sütunu resmî Trendyol tablosuyla (13.07.2026) doğrulandı (06.12.2026)');
    assert.equal(T.kargoTahmini({ kanal: 'trendyol', firma: 'Trendyol Express', desi: 24 }).dogrulandi, false, 'üçüncü taraf kaynaklı sütun doğrulanmamış kalır');
    assert.equal(H.kargoUcreti('dhl', 24), 44099);
    assert.equal(T.kargoTahmini({ kanal: 'trendyol', firma: 'Trendyol Express', desi: 24 }).net, 29335);
    assert.equal(T.kargoTahmini({ kanal: 'trendyol', firma: 'dhl', desi: 3.2 }).net, 12499, 'küsurat bir üst desiye');
  });

  await test('Barem: 350 TL altı ve 10 desiye kadar sabit ücret; sınır ve desi aşılınca desi tarifesi', () => {
    assert.equal(T.kargoTahmini({ kanal: 'trendyol', firma: 'dhl', desi: 2, tutar: 13900 }).net, 8958);
    assert.equal(T.kargoTahmini({ kanal: 'trendyol', firma: 'dhl', desi: 2, tutar: 13900, hizli: true }).net, 5708);
    assert.equal(T.kargoTahmini({ kanal: 'trendyol', firma: 'dhl', desi: 2, tutar: 20000 }).net, 9499, '200 TL alt sınır dahil');
    assert.equal(T.kargoTahmini({ kanal: 'trendyol', firma: 'dhl', desi: 2, tutar: 35000 }).net, 9799, '350 TL ve üstü barem değil');
    assert.equal(T.kargoTahmini({ kanal: 'trendyol', firma: 'dhl', desi: 11, tutar: 13900 }).net, 19999, '10 desi üstü barem değil');
  });

  await test('Tarife tarihi: tablo öncesi satışa yeni tablo uygulanmaz; DHL resmî tablodan (13.07.2026) beri geçerli; desi yoksa sahte kargo yok', () => {
    const eski = T.kargoTahmini({ kanal: 'trendyol', firma: 'dhl', desi: 24, gun: '2026-07-01' });
    assert.equal(eski.net, undefined);
    assert.match(eski.uyari, /13\.07\.2026/);
    // 06.12.2026: DHL sütunu resmî Trendyol tablosuyla birebir aynı → 13.07.2026'dan beri geçerli ve doğrulanmış
    const dhl = T.kargoTahmini({ kanal: 'trendyol', firma: 'DHL eCommerce Marketplace', desi: 24, gun: '2026-09-30' });
    assert.deepEqual([dhl.net, dhl.dogrulandi], [43799, true]);
    assert.match(dhl.tarife, /13\.07\.2026.*resmî/);
    const aras = T.kargoTahmini({ kanal: 'trendyol', firma: 'aras', desi: 24, gun: '2026-09-30' });
    assert.equal(aras.net, undefined, 'doğrulanmamış firma üçüncü taraf tablosunun gününden önce uygulanmaz');
    assert.match(aras.uyari, /05\.10\.2026/);
    assert.equal(T.kargoTahmini({ kanal: 'trendyol', firma: 'aras', desi: 24 }).dogrulandi, false);
    assert.equal(T.kargoTahmini({ kanal: 'trendyol', firma: 'dhl' }).net, undefined);
  });

  await test('Web: kargo anlaşması yok → tahmin yapılır ama her zaman "doğrulanmadı"', () => {
    const w = T.kargoTahmini({ kanal: 'web', firma: 'aras', desi: 3 });
    assert.ok(w.net > 0);
    assert.equal(w.dogrulandi, false);
    assert.match(w.uyari, /doğrulanmadı/);
  });

  await test('Hacimsel desi: en×boy×yükseklik/3000, ağırlık büyükse ağırlık, küsurat yukarı', () => {
    assert.equal(T.hacimselDesi({ en: 60, boy: 40, yukseklik: 30 }), 24);
    assert.equal(T.hacimselDesi({ en: 60, boy: 40, yukseklik: 30, kg: 31 }), 31);
    assert.equal(T.hacimselDesi({ en: 55, boy: 40, yukseklik: 30 }), 22);
    assert.equal(T.hacimselDesi({ en: 60, boy: 40 }), undefined, 'ölçü eksikse kesin desi yok');
  });

  await test('Trendyol hizmet bedeli 10,99 TL (15.06.2026’dan beri), öncesinde 0', () => {
    assert.equal(T.tyHizmetBedeli('2026-12-02'), 1099);
    assert.equal(T.tyHizmetBedeli('2026-06-01'), 0);
  });

  // ───────── Paketleme ─────────
  await test('Paketleme: aynı pakette ikinci ürün tam koli değil yarım; girilmeyen ürün "eksik"', () => {
    assert.deepEqual(F.gonderiPaketlemesi([{ tutar: 8000, adet: 1 }]), { tutar: 8000, eksik: false });
    assert.deepEqual(F.gonderiPaketlemesi([{ tutar: 8000, adet: 1 }, { tutar: 3000, adet: 2 }]), { tutar: 8000 + 1500 + 1500, eksik: false, coklu: true });
    assert.deepEqual(F.gonderiPaketlemesi([{ tutar: 8000, adet: 1 }, { tutar: undefined, adet: 1 }]), { tutar: 8000, eksik: true });
  });

  await test('Paketleme geçmişi: değişiklik eski satışın kârını değiştirmez', () => {
    const f = finansYap({ paketlemeGecmisi: { z1: [{ an: '2026-11-01T00:00:00Z', tutar: 8000 }, { an: '2026-12-10T00:00:00Z', tutar: 17500 }] } });
    assert.equal(F.paketlemeBul(f, 'z1', Date.parse('2026-12-02T12:00:00Z')).tutar, 8000);
    assert.equal(F.paketlemeBul(f, 'z1', Date.parse('2026-12-11T12:00:00Z')).tutar, 17500);
    assert.equal(F.paketlemeBul(f, 'z1', Date.parse('2026-10-01T12:00:00Z')).kaynak, 'ilk-kayit');
  });

  await test('Malzemeden paketleme: 2 m² patpat + sehpa kolisi + 20 TL köşe + 8 TL sarf = 147 TL', () => {
    const fiyat = F.OnMuhasebeAyarSema.parse({}).ambalajFiyatlari;
    assert.equal(P.paketlemeMalzemeToplami({ patpatM2: 2, koli: 'sehpa', koruyucu: 2000, sarf: 800 }, fiyat), 2400 + 9500 + 2000 + 800);
    assert.equal(P.onerilenPaketleme('ALH-ZIG-5234-CVZ'), 8000, 'SKU ile eşleşir');
    assert.equal(P.onerilenPaketleme('Zigon sehpa'), undefined, 'adla eşleşmez');
  });

  // ───────── Referans senaryolar (talimattaki rakamlar) ─────────
  await test('2.700 TL zigon (Trendyol): ürün satış kârı 1.158,08 TL, hakediş 2.017,87 TL, stopaj 24,55 TL kârdan düşmez', () => {
    const d = defter(finansYap(), [tySiparis('2700', '2026-12-02T12:00:00Z', 270000)]);
    assert.equal(d.length, 1);
    const r = d[0];
    assert.equal(r.kdvHaricGelir, 245455);
    assert.equal(r.komisyon, 11880);
    assert.equal(r.kargo, 52559, 'DHL 24 desi KDV dahil');
    assert.equal(r.hizmet, 1319, 'Trendyol hizmet bedeli 10,99 + KDV (tahmini)');
    assert.equal(r.paketleme, 8000);
    assert.equal(r.paketlemeKdvHaric, 6667);
    assert.equal(r.netKar, 115808);
    assert.equal(r.stopaj, 2455);
    assert.equal(r.hakedis, 201787, 'paketleme hakedişten düşmez; kargo ve hizmet düşer');
    assert.equal(r.hizmetTahmini, true);
  });

  await test('2.500 TL zigon (Trendyol): ürün satış kârı 983,59 TL', () => {
    const r = defter(finansYap(), [tySiparis('2500', '2026-12-02T12:00:00Z', 250000)])[0];
    assert.equal(r.netKar, 98359);
  });

  await test('Paketlemesi girilmemiş ürün: kâr 0 TL paketlemeyle hesaplanır ama kesin kâra sayılmaz, hakediş durumu değişmez', () => {
    const f = finansYap({ trendyol: [{ id: 'TY-2700', tarih: '2026-12-05', brut: 270000, indirim: 0, iade: 0, komisyon: 11880, hizmet: 1319, kargo: 52559, diger: 0, stopaj: 2455 }] }, { paketleme: undefined });
    const d = defter(f, [tySiparis('2700', '2026-12-02T12:00:00Z', 270000)]);
    assert.equal(d[0].durum, 'kesin', 'ekstre kesin: hakediş/KDV durumu paketlemeden etkilenmez');
    assert.equal(d[0].paketlemeEksik, true);
    const t = D.defterToplami(d);
    assert.equal(t.kesinKar, 0);
    assert.equal(t.tahminiKar, d[0].netKar);
    assert.equal(t.tahminiSatir, 1);
  });

  await test('Döküm: komisyon + kargo + hizmet + paketleme = kârı hesaplanan kesinti (kuruşu kuruşuna)', () => {
    const d = defter(finansYap(), [tySiparis('2700', '2026-12-02T12:00:00Z', 270000), tySiparis('2500', '2026-12-02T13:00:00Z', 250000)]);
    const t = D.defterToplami(d);
    assert.equal(t.karliKomisyon + t.karliKargo + t.karliHizmet + t.karliPaketleme, t.karliKesinti);
    assert.equal(t.karliPaketleme, 6667 * 2);
    assert.equal(t.kdvHaricGelir - t.karliKesinti - t.karliMaliyet, t.netKar);
  });

  await test('İade: satış ve ters kayıt birbirini götürür ama kullanılan ambalaj geri kazanılmış sayılmaz', () => {
    const f = finansYap({ trendyol: [{ id: 'TY-9001', tarih: '2026-12-04', brut: 270000, indirim: 0, iade: 270000, komisyon: 0, hizmet: 0, kargo: 52559, diger: 0, stopaj: 0 }] });
    const s = tySiparis('9001', '2026-12-02T12:00:00Z', 270000, { gecmis: [{ durum: 'iade', tarih: '2026-12-04T10:00:00Z' }] }, 'iade');
    const d = defter(f, [s]);
    const satis = d.find((r) => r.tur === 'satis');
    const ters = d.find((r) => r.tur === 'iade');
    assert.ok(satis && ters);
    assert.equal(satis.netKar + ters.netKar, -satis.paketlemeKdvHaric);
    assert.equal(ters.paketleme, 0);
  });

  // ───────── Gerçek kargo faturası ve çift gider ─────────
  const kargoFaturali = () => finansYap({
    trendyol: [{ id: 'TY-K-SERI1', tarih: '2026-12-08', brut: 0, indirim: 0, iade: 0, komisyon: 0, hizmet: 0, kargo: 53000, diger: 0, stopaj: 0 }],
    tyKargoFaturalari: { SERI1: { cekim: '2026-12-08T10:00:00Z', faturaToplami: 53000, kdvDahil: true, kalemler: [
      { siparisNo: '2700', parcelId: '7260001', tur: 'gonderi', tutar: 48000, desi: 18 },
      { siparisNo: '5555', parcelId: '7260002', tur: 'iade', tutar: 5000, desi: 2 },
    ] } },
  });

  await test('Kargo faturası detayı gelince sipariş kârında tahmin yerine gerçek tutar ve desi kullanılır', () => {
    const r = defter(kargoFaturali(), [tySiparis('2700', '2026-12-02T12:00:00Z', 270000)])[0];
    assert.equal(r.kargo, 48000);
    assert.equal(r.netKar, 245455 - 9900 - 40000 - 1099 - 6667 - 68182);
  });

  await test('Çift gider engeli: toplu kargo faturası çetelede ikinci kez düşülmez; yalnız iade kargosu (dağıtılamayan) gider olur', () => {
    const f = kargoFaturali();
    const d = defter(f, [tySiparis('2700', '2026-12-02T12:00:00Z', 270000)]);
    const h = O.ceteleHareketleri(f, d, '2026-12-01', '2026-12-31');
    const topluKesinti = h.filter((x) => x.tur === 'pazaryeri-kesinti');
    assert.equal(topluKesinti.length, 1);
    assert.equal(topluKesinti[0].kar, -Math.round(5000 / 1.2), 'yalnız iade kargosu');
    // Detay yokken: kargo faturası siparişlerin tarife tahmininde olduğundan hiç düşülmez
    const detaysiz = finansYap({ trendyol: f.trendyol });
    assert.equal(O.ceteleHareketleri(detaysiz, d, '2026-12-01', '2026-12-31').filter((x) => x.tur === 'pazaryeri-kesinti').length, 0);
  });

  await test('Kargo faturası kalem tutarının KDV durumu fatura toplamından bulunur', () => {
    assert.equal(K.kdvDurumuBul([{ tutar: 48000 }, { tutar: 5000 }], 53000), true);
    assert.equal(K.kdvDurumuBul([{ tutar: 40000 }], 48000), false);
    assert.equal(K.kdvDurumuBul([{ tutar: 30000 }], 48000), undefined);
  });

  await test('Aynı kargo faturası tekrar çekilmez (detayı olan seri no bekleyenlerde yok)', () => {
    const f = kargoFaturali();
    assert.equal(K.bekleyenKargoFaturalari(f).length, 0);
    const yeni = finansYap({ trendyol: f.trendyol });
    assert.deepEqual(K.bekleyenKargoFaturalari(yeni).map((x) => x.seriNo), ['SERI1']);
  });

  await test('Gerçek desi önerisi: tek ürünlü gönderilerden, en sık görülen değer; onaysız uygulanmaz', () => {
    const f = kargoFaturali();
    const harita = K.gercekDesiler(f, [
      { kanal: 'trendyol', siparisNo: '2700', kalemler: [{ urunId: 'z1', adet: 1, durum: 'teslim-edildi' }] },
      { kanal: 'hepsiburada', siparisNo: 'H1', kalemler: [{ urunId: 'u2', adet: 1, desi: 0.75, durum: 'teslim-edildi' }] },
    ]);
    assert.equal(K.onerilenDesi(harita.get('z1')), 18);
    assert.equal(K.onerilenDesi(harita.get('u2')), 0.75);
    assert.equal(f.hbUrunler.z1.desi, 24, 'ürünün desisi kendiliğinden değişmez');
  });

  await test('KDV tablosu: paketleme pazaryeri kesintisine karışmaz; kargo faturası kendi KDV’siyle tek kez işlenir', () => {
    const f = finansYap({ trendyol: [{ id: 'TY-2700', tarih: '2026-12-05', brut: 270000, indirim: 0, iade: 0, komisyon: 11880, hizmet: 0, kargo: 52559, diger: 0, stopaj: 2455 }] });
    const d = defter(f, [tySiparis('2700', '2026-12-02T12:00:00Z', 270000)]);
    assert.equal(d[0].hizmetTahmini, true);
    const [k] = O.kdvTablosu(f, d, ['2026-12']);
    const kesinDahil = 11880 + 52559;
    assert.equal(k.indirilecekKesinti, 0);
    assert.equal(k.tahminiKesintiKdv, kesinDahil - Math.round(kesinDahil * 100 / 120) + 1319 - 1099);
    const parca = { tarih: Date.parse('2026-12-05T09:00:00Z'), tur: 'DeductionInvoices', odenen: false,
      brut: 0, indirim: 0, iade: 0, komisyon: 0, hizmet: 0, kargo: 11_000, diger: 0, banka: 0, stopaj: 0,
      kaynak: { id: 'kargo-1', servis: 'otherfinancials', hamTur: 'DeductionInvoices', borc: 11_000,
        alacak: 0, faturaNo: 'DCA2026000000001', vergi: 1_000, altTur: 'kargo', durum: 'islendi' } };
    f.trendyol[0].parcalar = { 'kargo-1': parca };
    f.trendyol.push({ ...f.trendyol[0], id: 'TY-K-kargo-1' });
    assert.equal(O.kdvTablosu(f, d, ['2026-12'])[0].indirilecekKesinti, 1_000);
    delete parca.kaynak.vergi;
    assert.equal(O.kdvTablosu(f, d, ['2026-12'])[0].indirilecekKesinti, 0);
  });

  await test('Ambalaj alımı faaliyet gideri değil (tüketimi sipariş kârında); KDV’si indirilir', () => {
    assert.ok(!D.FAALIYET_GIDERLERI.includes('paket'));
  });

  await test('Fiyat ekranı hesabı: paketleme ve kargo tutarı verilince başabaş ve hedef fiyat bunları içerir', () => {
    const g = { oranBp: 440, komisyonKdvDahil: true, urunKdv: 10, desi: 24, kargoFirmasi: 'dhl', kargoNet: 43799, paketleme: 6667, islemBedeli: 0, hizmetBedeli: 1099, stopajBp: 100, maliyet: 68182 };
    const h = H.satisHesabi({ ...g, fiyat: 270000 });
    assert.equal(h.netKar, 115808, 'sipariş kârıyla aynı');
    const basaBas = H.hedefFiyat(g, 0);
    assert.ok(H.satisHesabi({ ...g, fiyat: basaBas }).netKar >= 0);
    assert.ok(H.satisHesabi({ ...g, fiyat: basaBas - 100 }).netKar < 0);
  });

  // ───────── 04.12.2026 tamamlama: QA-04 birleşimi, PayTR vergisi, iade zararı, çoklu paket ─────────
  const KMP = await vite.ssrLoadModule('/src/lib/kampanya.ts');
  const SM = await vite.ssrLoadModule('/src/lib/siparisMerkezi.ts');

  await test('PayTR vergi durumu: doğrulanmamışsa kesintinin tamamı gider; KDV dahilse KDV hariç; KDV hariçse brüt ×1,2', () => {
    assert.equal(F.posMaliyeti(2890, 'dogrulanmadi'), 2890);
    assert.equal(F.posMaliyeti(2890, 'bsmv-dahil'), 2890);
    assert.equal(F.posMaliyeti(2890, 'kdv-dahil'), 2408);
    assert.equal(F.posBrutKesinti(2890, 'kdv-haric'), 3468);
    assert.equal(F.posMaliyeti(F.posBrutKesinti(2890, 'kdv-haric'), 'kdv-haric'), 2890);
    assert.equal(F.OnMuhasebeAyarSema.parse({}).posVergi, 'dogrulanmadi', 'varsayılan doğrulanmadı');
  });

  const webSiparis = (no, tarih, kalemler, ek = {}) => {
    const urunlerToplami = kalemler.reduce((t, k) => t + k.toplam, 0);
    return {
      no, token: 't', tarih, durum: 'teslim-edildi', musteri: { ad: 'A', soyad: 'B', tel: '1' }, teslimat: { il: 'x', ilce: 'y', adres: 'z' },
      fatura: { tip: 'bireysel' }, kalemler: kalemler.map((k) => ({ tip: 'urun', parcalar: [], indirim: 0, birimFiyat: k.toplam / k.adet, ...k })),
      urunlerToplami, setIndirimi: 0, sepetIndirimi: 0, kampanyaIndirimi: 0, kargo: 0, toplam: urunlerToplami, stokDusuldu: true,
      gecmis: [{ tarih, durum: 'odendi' }], ...ek,
    };
  };

  await test('Web kartlı satış: %2,89 doğrulanmamış vergiyle tamamı gider, not düşülür; KDV dahil seçilince kâr artar', () => {
    const s = webSiparis('W1', '2026-12-02T10:00:00Z', [{ id: 'z1', ad: 'Zigon', adet: 1, toplam: 2700 }], { paytr: { ref: 'AL' + 'a'.repeat(32), sonuc: 'odendi', test: false, beklemeBitis: 0 } });
    const f1 = finansYap({ onMuhasebe: { posOranBp: 289 } });
    const f2 = finansYap({ onMuhasebe: { posOranBp: 289, posVergi: 'kdv-dahil' } });
    const k1 = SM.webKazancHesapla(s, f1, () => 10, 'aras', false);
    const k2 = SM.webKazancHesapla(s, f2, () => 10, 'aras', false);
    assert.equal(k1.komisyon, 7803, '2.700 × %2,89');
    assert.match(k1.not, /vergi durumu doğrulanmadı/);
    assert.equal(k2.tahminiNetKar - k1.tahminiNetKar, 7803 - Math.round(7803 * 100 / 120));
    assert.equal(k1.kargoDogrulanmadi, true);
  });

  await test('İade ekstreye düşmeden: giden + dönüş kargosu ve iade edilmeyen hizmet bedeli tahmini zarar; ambalaj geri kazanılmaz', () => {
    const s = tySiparis('9100', '2026-11-25T10:00:00Z', 300000, { gecmis: [{ durum: 'kargoda', tarih: '2026-11-26T10:00:00Z' }, { durum: 'teslim-edildi', tarih: '2026-11-27T10:00:00Z' }, { durum: 'iade', tarih: '2026-12-01T10:00:00Z' }] }, 'iade');
    const d = defter(finansYap(), [s]);
    const kayip = d.find((r) => r.tur === 'iade-kaybi');
    assert.ok(kayip, 'ekstre yokken de zarar satırı var');
    assert.equal(kayip.durum, 'tahmini');
    assert.equal(kayip.kargoTahmini, true);
    assert.equal(kayip.hizmetTahmini, true);
    assert.equal(kayip.kargo, 52559 * 2, 'giden + dönüş DHL 24 desi');
    assert.equal(kayip.netKar, -(43799 * 2 + 1099));
    const toplam = D.defterToplami(d).netKar;
    assert.equal(toplam, kayip.netKar - 6667, 'satış + ters kayıt + zarar = kargo ×2 + hizmet + ambalaj');
  });

  await test('Kargo faturasındaki gerçek dönüş kargosu tahminin yerine geçer ve çetelede ikinci kez düşülmez', () => {
    const f = finansYap({
      trendyol: [{ id: 'TY-K-SERI9', tarih: '2026-12-05', brut: 0, indirim: 0, iade: 0, komisyon: 0, hizmet: 0, kargo: 98000, diger: 0, stopaj: 0 }],
      tyKargoFaturalari: { SERI9: { cekim: '2026-12-05T10:00:00Z', faturaToplami: 98000, kdvDahil: true, kalemler: [
        { siparisNo: '9100', parcelId: '1', tur: 'gonderi', tutar: 48000, desi: 18 },
        { siparisNo: '9100', parcelId: '2', tur: 'iade', tutar: 50000, desi: 18 },
      ] } },
    });
    const s = tySiparis('9100', '2026-11-25T10:00:00Z', 300000, { gecmis: [{ durum: 'kargoda', tarih: '2026-11-26T10:00:00Z' }, { durum: 'iade', tarih: '2026-12-01T10:00:00Z' }] }, 'iade');
    const d = defter(f, [s]);
    const kayip = d.find((r) => r.tur === 'iade-kaybi');
    assert.equal(kayip.kargo, 98000, 'gerçek giden 480 + dönüş 500 TL');
    assert.ok(!kayip.kargoTahmini);
    const h = O.ceteleHareketleri(f, d, '2026-11-01', '2026-12-31');
    assert.equal(h.filter((x) => x.tur === 'pazaryeri-kesinti').length, 0, 'toplu fatura tamamen siparişlere dağıtıldı');
  });

  await test('Tek günlük çetele: o gün satışı olmayan siparişin kargo faturası "sipariş dışı" gider sayılmaz (sistemdeki tüm siparişlere bakılır)', () => {
    const f = finansYap({
      trendyol: [{ id: 'TY-K-SERI7', tarih: '2026-12-05', brut: 0, indirim: 0, iade: 0, komisyon: 0, hizmet: 0, kargo: 48000, diger: 0, stopaj: 0 }],
      tyKargoFaturalari: { SERI7: { cekim: '2026-12-05T10:00:00Z', faturaToplami: 48000, kdvDahil: true, kalemler: [{ siparisNo: '2700', parcelId: '1', tur: 'gonderi', tutar: 48000, desi: 18 }] } },
    });
    const bilinen = O.tyBilinenSiparisler([{ kanal: 'trendyol', siparisNo: '2700' }, { kanal: 'trendyol', siparisNo: 'T1', ortam: 'test' }]);
    assert.ok(!bilinen.has('T1'), 'test kaydı sayılmaz');
    assert.equal(O.ceteleHareketleri(f, [], '2026-12-05', '2026-12-05', bilinen).filter((x) => x.tur === 'pazaryeri-kesinti').length, 0);
    // Siparişi sistemde olmayan gönderi: gider olarak kalır
    assert.equal(O.ceteleHareketleri(f, [], '2026-12-05', '2026-12-05', new Set()).filter((x) => x.tur === 'pazaryeri-kesinti').length, 1);
  });

  await test('Teslim edilmeden iptal (kargoya çıkmamış): kargo, hizmet ve ambalaj zararı yazılmaz', () => {
    const s = tySiparis('9200', '2026-11-25T10:00:00Z', 300000, {}, 'iptal');
    const d = defter(finansYap(), [s]);
    assert.equal(d.filter((r) => r.tur === 'iade-kaybi').length, 0);
    assert.equal(D.defterToplami(d).netKar, 0);
  });

  await test('Kısmi iade: giden kargo, paketleme ve hizmet satışta kalır; dönüş kargosu ayrı tahmini zarar satırı', () => {
    const s = tySiparis('9300', '2026-12-01T10:00:00Z', 540000);
    s.kalemler[0].adet = 2;
    s.kalemler[0].iadeler = [{ id: 'i1', tarih: '2026-12-04T10:00:00Z', adet: 1, karar: 'stoga' }];
    const d = defter(finansYap(), [s]);
    const donus = d.find((r) => r.anahtar.endsWith(':donus-kargo'));
    assert.ok(donus, 'dönüş kargosu satırı');
    assert.equal(donus.kargo, 52559);
    assert.equal(donus.kargoTahmini, true);
    assert.equal(donus.netKar, -43799);
  });

  await test('Çok ürünlü paket: paketleme "yarım" kuralı tahmini işaretlenir; siparişte gerçek tutar girilince işaret kalkar', () => {
    const s = tySiparis('9400', '2026-12-02T12:00:00Z', 540000);
    s.kalemler[0].adet = 2;
    const f = finansYap();
    const k = SM.pazaryeriKazancHesapla(s, magaza, f, undefined, () => 10, false);
    assert.equal(k.paketleme, 8000 + 4000);
    assert.equal(k.paketlemeTahmini, true);
    const f2 = finansYap({ siparisPaketleme: { 'trendyol-9400': { tutar: 17500, an: '2026-12-02T13:00:00Z' } } });
    const k2 = SM.pazaryeriKazancHesapla(s, magaza, f2, undefined, () => 10, false);
    assert.equal(k2.paketleme, 17500);
    assert.ok(!k2.paketlemeTahmini);
    assert.equal(k2.paketlemeElle, true);
  });

  await test('Kampanya sonrası kâr (QA-04) fiyat ekranı ve sipariş kârıyla aynı kuralla: kargo, hizmet ve paketleme dahil', () => {
    const f = finansYap();
    const ayar = { kanallar: { trendyol: { urunler: { z1: { kod: 'Z', satista: true, kanalFiyat: 2700, komisyonBp: 440 } }, ilanlar: { z1: { kdv: 10 } }, fiyatKurali: { yuzde: 0, ekTL: 0, yuvarla: false } }, hepsiburada: { urunler: {}, ilanlar: {} } } };
    const u = { id: 'z1', fiyat: 3000, durum: 'yayinda', kategoriler: [], sepetteIndirim: 0 };
    const { girdi } = KMP.kanalGirdisi(u, 'trendyol', f, ayar, { trendyol: 'DHL eCommerce Marketplace' });
    const sonuc = KMP.kampanyaHesabi(270000, [], girdi);
    assert.equal(sonuc.netKar, 115808, 'sipariş kârıyla aynı (1.158,08 TL)');
    // Satıcının karşıladığı %10 kupon kâra yansır, Trendyol'un karşıladığı kupon yansımaz
    const satici = KMP.kampanyaHesabi(270000, [{ ad: 'Kupon', tur: 'kupon', indirimTur: 'yuzde', deger: 1000, saticiPayiBp: 10000 }], girdi);
    const platform = KMP.kampanyaHesabi(270000, [{ ad: 'TY kuponu', tur: 'kupon', indirimTur: 'yuzde', deger: 1000, saticiPayiBp: 0 }], girdi);
    assert.ok(satici.netKar < sonuc.netKar);
    assert.equal(platform.netKar, sonuc.netKar, 'platform kuponu satıcı gideri değil');
    assert.equal(platform.musteri, 243000);
  });

  await test('Trendyol\'da gönderi yoksa kargo firması DHL eCommerce kabul edilir (işletmenin anlaşması)', () => {
    assert.equal(H.kanalKargoFirmasi('trendyol', {}, { hbKargoFirmasi: 'aras' }), 'dhl');
  });
} finally {
  await vite.close();
}
console.log(`\n${gecen} geçti, ${kalan} kaldı`);
process.exit(kalan ? 1 : 0);
