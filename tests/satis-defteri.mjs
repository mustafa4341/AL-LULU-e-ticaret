/**
 * AL LULU HOME — Satış defteri ve kâr hesabı doğruluk testleri (izole; canlı veritabanına/pazaryerine dokunmaz).
 * Çalıştırma: node tests/satis-defteri.mjs
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

for (const k of Object.keys(process.env)) {
  if (/^(SUPABASE|TRENDYOL|HEPSIBURADA|PAYTR|SMTP|CRON|ZAMANLAYICI|PAZARYERI)_/.test(k)) delete process.env[k];
}
const repoKoku = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(pathToFileURL(path.join(repoKoku, 'package.json')).href);
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const vite = await createServer({ root: repoKoku, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });

let gecen = 0;
let kalan = 0;
async function test(ad, fn) {
  try { await fn(); gecen++; console.log(`  PASS  ${ad}`); } catch (e) { kalan++; console.error(`  FAIL  ${ad}\n        → ${e.stack}`); }
}

try {
  const finansMod = await vite.ssrLoadModule('/src/lib/finans.ts');
  const defterMod = await vite.ssrLoadModule('/src/lib/satisDefteri.ts');
  const disari = await vite.ssrLoadModule('/src/lib/finansDisari.ts');
  const tarife = await vite.ssrLoadModule('/src/lib/hepsiburadaTarife.ts');
  const { satisDefteri, urunKarliligi, defterToplami, faaliyetOzeti, paylastir } = defterMod;

  const magaza = { urunler: [
    { id: 'u1', marka: 'Fissler', kisaAd: 'Düdüklü Tencere', kategoriler: [] },
    { id: 'u2', marka: 'Tefal', kisaAd: 'Tava', kategoriler: [] },
  ], setler: [] };
  const finansYap = (ek = {}) => finansMod.FinansSema.parse({
    belgeler: [], giderler: [], trendyol: [], olaylar: [],
    maliyetGecmisi: {
      u1: [{ an: '2026-01-01T00:00:00Z', maliyet: 791667 }],
      u2: [{ an: '2026-01-01T00:00:00Z', maliyet: 100000 }],
    },
    hbUrunler: { u1: { kategori: 'elle', desi: 3, kdv: 20, maliyet: 791667 }, u2: { kategori: 'elle', desi: 2, kdv: 20, maliyet: 100000 } },
    ...ek,
  });
  const webSiparis = (no, tarih, kalemler, kargo = 0) => {
    const urunlerToplami = kalemler.reduce((t, k) => t + k.toplam, 0);
    return {
      no, token: 't', tarih, durum: 'teslim-edildi', musteri: { ad: 'A', soyad: 'B', tel: '1' }, teslimat: { il: 'x', ilce: 'y', adres: 'z' },
      fatura: { tip: 'bireysel' }, kalemler: kalemler.map((k) => ({ tip: 'urun', parcalar: [], indirim: 0, birimFiyat: k.toplam / k.adet, ...k })),
      urunlerToplami, setIndirimi: 0, sepetIndirimi: 0, kampanyaIndirimi: 0, kargo, toplam: urunlerToplami + kargo, stokDusuldu: true,
      gecmis: [{ tarih, durum: 'odendi' }],
    };
  };
  const tySiparis = (siparisNo, tarih, kalemler, durum = 'teslim-edildi') => ({
    id: 'ty-' + siparisNo, kanal: 'trendyol', siparisNo, tarih, durum, hamDurum: '', toplam: kalemler.reduce((t, k) => t + k.tutar, 0),
    kalemler: kalemler.map((k, i) => ({ anahtar: 'k' + i, stok: 'dusuldu', dusulen: k.adet, eksik: 0, durum, ...k })),
    kaynak: 'api', stokDisi: false, ilkAktarim: tarih, sonAktarim: tarih, gecmis: [],
  });
  const girdi = (ek) => ({ webSiparisleri: [], pazaryeriSiparisleri: [], magaza, kanalDurumuBul: () => 'canli', ...ek });

  await test('Rapordaki sayısal örnek: 13.500 TL satış, ekstre kesintileri → kâr 2.818,33 TL, hakediş 12.769,50 TL, stopaj kârı düşürmez', () => {
    const finans = finansYap({ trendyol: [{ id: 'TY-1001', tarih: '2026-11-10', brut: 1350000, indirim: 0, iade: 0, komisyon: 48600, hizmet: 1200, kargo: 12000, diger: 0, stopaj: 11250 }] });
    const d = satisDefteri(girdi({ finans, pazaryeriSiparisleri: [tySiparis('1001', '2026-11-10T09:00:00Z', [{ urunId: 'u1', ad: 'Tencere', adet: 1, tutar: 1350000 }])] }));
    assert.equal(d.length, 1);
    const r = d[0];
    assert.equal(r.kdvHaricGelir, 1125000);
    assert.equal(r.maliyet, 791667);
    assert.equal(r.kesintiKdvHaric, 51500);
    assert.equal(r.netKar, 281833);
    assert.equal(r.stopaj, 11250);
    assert.equal(r.hakedis, 1276950);
    assert.equal(r.durum, 'kesin');
    assert.notEqual(r.netKar, r.hakedis, 'kâr ile hakediş aynı şey değildir');
  });

  await test('Alış maliyeti sonradan değişince eski satışın kârı değişmez (satış anı maliyeti)', () => {
    const gecmis = { u1: [{ an: '2026-01-01T00:00:00Z', maliyet: 791667 }, { an: '2026-11-20T00:00:00.000Z', maliyet: 875000 }] };
    const finans = finansYap({ maliyetGecmisi: gecmis });
    finans.hbUrunler.u1.maliyet = 875000; // güncel maliyet artık yeni değer
    const once = webSiparis('W1', '2026-11-10T10:00:00Z', [{ id: 'u1', ad: 'Tencere', adet: 1, toplam: 13500 }]);
    const sonra = webSiparis('W2', '2026-11-25T10:00:00Z', [{ id: 'u1', ad: 'Tencere', adet: 1, toplam: 14999 }]);
    const d = satisDefteri(girdi({ finans, webSiparisleri: [once, sonra] }));
    const w1 = d.find((x) => x.siparisNo === 'W1');
    const w2 = d.find((x) => x.siparisNo === 'W2');
    assert.equal(w1.maliyet, 791667);
    assert.equal(w2.maliyet, 875000);
    assert.equal(w1.musteriOdedigi, 1350000, 'satış fiyatı siparişin kendi kaydından');
    assert.equal(w1.maliyetKaynagi, 'satis-ani');
  });

  await test('Web: KDV hariç gelir − tahmini kargo − maliyet; kargo tahsilatı gelire, ürün fiyatı değişse eski satış aynı', () => {
    const finans = finansYap();
    const s = webSiparis('W3', '2026-11-12T10:00:00Z', [{ id: 'u1', ad: 'Tencere', adet: 1, toplam: 13500 }], 60);
    const d1 = satisDefteri(girdi({ finans, webSiparisleri: [s] }));
    const kargo = tarife.kargoUcreti('aras', 3);
    assert.equal(d1[0].kdvHaricGelir, 1125000 + 5000);
    assert.equal(d1[0].netKar, 1125000 + 5000 - kargo - 791667);
    assert.equal(d1[0].musteriOdedigi, 1356000);
    magaza.urunler[0].fiyat = 99999;
    const d2 = satisDefteri(girdi({ finans, webSiparisleri: [s] }));
    assert.equal(d2[0].netKar, d1[0].netKar);
    delete magaza.urunler[0].fiyat;
  });

  await test('Çok ürünlü siparişte kargo ve kesintiler ürünlere bir kez dağıtılır; satırların toplamı siparişe eşit', () => {
    const finans = finansYap({ trendyol: [{ id: 'TY-2002', tarih: '2026-11-11', brut: 1500000, indirim: 0, iade: 0, komisyon: 54001, hizmet: 1200, kargo: 12000, diger: 0, stopaj: 12500 }] });
    const s = tySiparis('2002', '2026-11-11T09:00:00Z', [
      { urunId: 'u1', ad: 'Tencere', adet: 1, tutar: 1350000 },
      { urunId: 'u2', ad: 'Tava', adet: 1, tutar: 150000 },
    ]);
    const d = satisDefteri(girdi({ finans, pazaryeriSiparisleri: [s] }));
    assert.equal(d.length, 2);
    assert.equal(d[0].kargo + d[1].kargo, 12000, 'kargo iki kez yazılmaz');
    assert.equal(d[0].komisyon + d[1].komisyon, 54001, 'kuruş farkı kaybolmaz');
    assert.equal(d[0].kdvHaricGelir + d[1].kdvHaricGelir, 1250000);
    assert.equal(d[0].kesintiKdvHaric + d[1].kesintiKdvHaric, Math.round((54001 + 12000 + 1200) / 1.2));
  });

  await test('Maliyeti olmayan üründe sahte kâr yok: durum eksik, toplam kâra katılmaz', () => {
    const finans = finansYap();
    delete finans.hbUrunler.u2.maliyet;
    delete finans.maliyetGecmisi.u2;
    const d = satisDefteri(girdi({ finans, webSiparisleri: [
      webSiparis('W4', '2026-11-13T10:00:00Z', [{ id: 'u2', ad: 'Tava', adet: 2, toplam: 3000 }]),
      webSiparis('W5', '2026-11-13T11:00:00Z', [{ id: 'u1', ad: 'Tencere', adet: 1, toplam: 13500 }]),
    ] }));
    const eksik = d.find((x) => x.siparisNo === 'W4');
    assert.equal(eksik.durum, 'eksik');
    assert.equal(eksik.netKar, undefined);
    const t = defterToplami(d);
    assert.equal(t.eksikSatir, 1);
    assert.equal(t.netKar, d.find((x) => x.siparisNo === 'W5').netKar);
    const u = urunKarliligi(d).find((x) => x.urunId === 'u2');
    assert.equal(u.adet, 2);
    assert.equal(u.adetBasiKar, undefined);
  });

  await test('Döküm toplamı = net kâr: eksik satışlar ayrı satır, maliyet/kesinti yalnız kârı hesaplananlardan (F-04; ekran toplamı ve Excel)', () => {
    const finans = finansYap({ giderler: [{ id: '00000000-0000-4000-8000-000000000009', tarih: '2026-11-13', tutar: 12000, kdv: 2000, not: '', kategori: 'reklam', olusturma: '' }] });
    delete finans.hbUrunler.u2.maliyet;
    delete finans.maliyetGecmisi.u2;
    const d = satisDefteri(girdi({ finans, bas: '2026-11-01', son: '2026-11-30',
      webSiparisleri: [
        webSiparis('W9', '2026-11-13T10:00:00Z', [{ id: 'u2', ad: 'Tava', adet: 1, toplam: 3000 }], 60), // maliyet yok, kargo kesintisi var
        webSiparis('W10', '2026-11-13T11:00:00Z', [{ id: 'u1', ad: 'Tencere', adet: 1, toplam: 13500 }]),
      ],
      // Ekstresi gelmemiş, komisyon oranı okunmamış Trendyol satışı: maliyet biliniyor ama kesinti bilinmiyor
      pazaryeriSiparisleri: [tySiparis('5005', '2026-11-14T09:00:00Z', [{ urunId: 'u1', ad: 'Tencere', adet: 1, tutar: 1350000 }])] }));
    assert.equal(d.filter((x) => x.durum === 'eksik').length, 2, 'senaryoda iki eksik satır olmalı');
    const t = defterToplami(d);
    assert.equal(t.kdvHaricGelir - t.eksikGelir - t.karliMaliyet - t.karliKesinti, t.netKar, 'adım adım döküm net kâra eşit');
    assert.equal(t.kdvHaricGelir - t.eksikGelir, t.karliGelir);
    assert.notEqual(t.kdvHaricGelir - t.eksikGelir - t.maliyet - t.kesintiKdvHaric, t.netKar, 'eski sütun toplamlarıyla tutmuyordu (senaryo hatayı yakalıyor)');
    const o = faaliyetOzeti(d, finans.giderler, '2026-11-01', '2026-11-30');
    assert.equal(o.kdvHaricGelir - o.eksikGelir - o.karliMaliyet - o.karliKesinti - o.faaliyetGideri, o.faaliyetKari);
    // Excel "Aylık özet" satırı kendi içinde tutar
    const aylik = disari.muhasebeTablolari(finans, [], '2026-11-01', '2026-11-30', [], d).find((x) => x.kod === 'aylik');
    const [bas, satir] = aylik.satirlar;
    const sut = (ad) => { const i = bas.findIndex((x) => x.startsWith(ad)); assert.ok(i >= 0, ad + ' sütunu yok'); return Math.round(satir[i] * 100); };
    assert.equal(sut('KDV hariç satış geliri') - sut('Maliyeti/komisyonu eksik') - sut('Satılan ürün maliyeti') - sut('Komisyon + kargo + hizmet'), sut('Ürün satış kârı'));
    assert.equal(sut('Ürün satış kârı') - sut('Reklam, paketleme'), sut('Faaliyet kârı'));
  });

  await test('Platformun karşıladığı kupon satıcı gelirini düşürmez (tahmini tarife)', () => {
    const finans = finansYap();
    const envanter = { kanallar: { trendyol: { urunler: { u1: { komisyonBp: 360 } }, ilanlar: {} } } };
    const s = tySiparis('3003', '2026-11-14T09:00:00Z', [{ urunId: 'u1', ad: 'Tencere', adet: 1, tutar: 1250000, kanalIndirimi: 100000, komisyonBp: 360 }]);
    const d = satisDefteri(girdi({ finans, envanter, pazaryeriSiparisleri: [s] }));
    assert.equal(d[0].musteriOdedigi, 1250000);
    assert.equal(d[0].saticiGeliri, 1350000);
    assert.equal(d[0].kdvHaricGelir, 1125000);
    assert.equal(d[0].durum, 'tahmini');
  });

  await test('İade edilen Trendyol siparişi: satış + ters kayıt net sıfır, geri alınmayan kargo zarar olarak yazılır (QA-01 P1-02)', () => {
    const finans = finansYap({ trendyol: [{ id: 'TY-4004', tarih: '2026-11-15', brut: 1350000, indirim: 0, iade: 1350000, komisyon: 0, hizmet: 0, kargo: 24000, diger: 0, stopaj: 0 }] });
    const s = tySiparis('4004', '2026-11-15T09:00:00Z', [{ urunId: 'u1', ad: 'Tencere', adet: 1, tutar: 1350000 }], 'iade');
    const d = satisDefteri(girdi({ finans, pazaryeriSiparisleri: [s] }));
    assert.deepEqual(d.map((r) => r.tur).sort(), ['iade', 'iade-kaybi', 'satis']);
    const kayip = d.find((r) => r.tur === 'iade-kaybi');
    assert.equal(kayip.adet, 0);
    assert.equal(kayip.netKar, -20000);
    assert.equal(d.reduce((t, r) => t + r.adet, 0), 0, 'net satılan adet 0');
    assert.equal(d.reduce((t, r) => t + r.musteriOdedigi, 0), 0, 'satış + iade = 0 ciro');
    assert.equal(defterToplami(d).netKar, -20000, 'toplam kâr etkisi yalnız geri alınmayan kargo');
  });

  await test('Faaliyet kârı: reklam düşülür, ürün alım faturası ve web kargo faturası ikinci kez düşülmez', () => {
    const finans = finansYap({ giderler: [
      { id: '00000000-0000-4000-8000-000000000001', tarih: '2026-11-10', tutar: 50000, not: '', kategori: 'reklam', olusturma: '' },
      { id: '00000000-0000-4000-8000-000000000002', tarih: '2026-11-10', tutar: 9000000, not: '', kategori: 'urun', olusturma: '' },
      { id: '00000000-0000-4000-8000-000000000003', tarih: '2026-11-10', tutar: 30000, not: '', kategori: 'kargo', olusturma: '' },
    ] });
    const d = satisDefteri(girdi({ finans, webSiparisleri: [webSiparis('W6', '2026-11-10T10:00:00Z', [{ id: 'u1', ad: 'Tencere', adet: 1, toplam: 13500 }])] }));
    const o = faaliyetOzeti(d, finans.giderler, '2026-11-01', '2026-11-30');
    assert.equal(o.faaliyetGideri, 50000);
    assert.equal(o.faaliyetKari, o.netKar - 50000);
  });

  await test('Tarih filtresi: aralık dışı satış gelmez; kanal filtresi çalışır', () => {
    const finans = finansYap();
    const web = [webSiparis('W7', '2026-10-31T20:59:00Z', [{ id: 'u1', ad: 'T', adet: 1, toplam: 100 }]), webSiparis('W8', '2026-10-31T21:01:00Z', [{ id: 'u1', ad: 'T', adet: 1, toplam: 100 }])];
    const d = satisDefteri(girdi({ finans, webSiparisleri: web, bas: '2026-11-01', son: '2026-11-30' }));
    assert.deepEqual(d.map((x) => x.siparisNo), ['W8'], 'İstanbul saatine göre 1 Kasım 00:01');
    assert.equal(satisDefteri(girdi({ finans, webSiparisleri: web, kanal: 'trendyol' })).length, 0);
  });

  await test('paylastir: toplam korunur (pozitif, negatif, sıfır ağırlık)', () => {
    for (const [t, w] of [[100, [1, 1, 1]], [-7, [2, 1]], [5, [0, 0]], [12001, [1350000, 150000]]]) {
      assert.equal(paylastir(t, w).reduce((a, b) => a + b, 0), t);
    }
  });

  await test('Excel: Satış defteri ve Ürün kârlılığı sayfaları paneldeki toplamla birebir; 26+ sütun adresi doğru', () => {
    const finans = finansYap({ trendyol: [{ id: 'TY-1001', tarih: '2026-11-10', brut: 1350000, indirim: 0, iade: 0, komisyon: 48600, hizmet: 1200, kargo: 12000, diger: 0, stopaj: 11250 }] });
    const py = [tySiparis('1001', '2026-11-10T09:00:00Z', [{ urunId: 'u1', ad: 'Tencere', adet: 1, tutar: 1350000 }])];
    const d = satisDefteri(girdi({ finans, pazaryeriSiparisleri: py, bas: '2026-11-01', son: '2026-11-30' }));
    const tablolar = disari.muhasebeTablolari(finans, [], '2026-11-01', '2026-11-30', py, d);
    const defterSayfasi = tablolar.find((t) => t.kod === 'satis-defteri');
    const urunSayfasi = tablolar.find((t) => t.kod === 'urun-karliligi');
    const aylik = tablolar.find((t) => t.kod === 'aylik');
    assert.equal(defterSayfasi.satirlar.length, 3);
    assert.equal(defterSayfasi.satirlar.at(-1)[0], 'TOPLAM');
    const karSut = defterSayfasi.satirlar[0].indexOf('Net kâr (TL, KDV hariç)');
    assert.equal(defterSayfasi.satirlar[1][karSut], 2818.33);
    assert.equal(urunSayfasi.satirlar[1][urunSayfasi.satirlar[0].indexOf('Net kâr (TL)')], 2818.33);
    assert.equal(aylik.satirlar[1][aylik.satirlar[0].indexOf('Ürün satış kârı (TL)')], 2818.33);
    const xlsx = disari.xlsxOlustur([{ ad: 'x', satirlar: [Array.from({ length: 30 }, (_, i) => i)] }]);
    assert.ok(Buffer.from(xlsx).length > 0);
  });

  await test('maliyetBul: geçmiş yoksa eksik, geçmiş varsa satış anındaki; silinen maliyet eksik', () => {
    const f = finansYap({ maliyetGecmisi: { u2: [{ an: '2026-01-01T00:00:00Z', maliyet: 100 }, { an: '2026-11-20T00:00:00Z', maliyet: null }] } });
    assert.deepEqual(finansMod.maliyetBul(f, 'u1', Date.now()), { kaynak: 'eksik' });
    assert.equal(finansMod.maliyetBul(f, 'u2', Date.parse('2026-11-01')).maliyet, 100);
    assert.equal(finansMod.maliyetBul(f, 'u2', Date.parse('2026-11-21')).kaynak, 'eksik');
  });

  console.log(`\nSonuç: ${gecen} geçti, ${kalan} başarısız.`);
  if (kalan > 0) process.exitCode = 1;
} finally {
  await vite.close();
}
