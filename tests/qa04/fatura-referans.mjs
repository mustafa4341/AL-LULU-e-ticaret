/**
 * QA-04 §8.5–8.6 — Referans fatura testleri (bağımsız beklenen değerler; test edilen fonksiyonla ÜRETİLMEZ).
 * Referans: kullanıcının gönderdiği İMZASIZ zigon sehpa faturası (nihai resmî belge sayılmaz):
 *   indirimsiz 4.000 TL · satış 2.700 TL · adet 1 · KDV %10 → birim 3.636,37 · iskonto %32,50 = 1.181,82 · matrah 2.454,55 ·
 *   KDV 245,45 · toplam 2.700,00. Aynı ürünün 2.500 TL satışı ve farklı KDV oranlı Fissler siparişleri de sınanır.
 * Sentetik veri; GİB'e, pazaryerine, canlı veritabanına dokunmaz.  Çalıştırma: node tests/qa04/fatura-referans.mjs
 */
import { test, bitir, yukle, assert, uretici, TOHUM } from './_ortam.mjs';

const finansMod = await yukle('/src/lib/finans.ts');
const fm = await yukle('/src/lib/faturaMerkezi.ts');
const ft = await yukle('/src/lib/faturaTaslak.ts');
const gp = await yukle('/src/lib/gibPortal.ts');
const ts = await yukle('/src/lib/tasiyici.ts');
const SIMDI = Date.parse('2026-11-12T12:00:00Z');
const DHL = { ...ts.VARSAYILAN_TASIYICILAR[0], dogrulama: { tarih: '2026-11-01T00:00:00Z', belge: 'TEST-KARGO-FATURASI' } };
const finans = () => finansMod.FinansSema.parse({
  belgeler: [], giderler: [], trendyol: [], olaylar: [], tasiyicilar: [DHL],
  hbUrunler: { zigon: { kategori: 'elle', kdv: 10 }, fissler: { kategori: 'elle', kdv: 20 } },
});
const kalem = (o) => ({ anahtar: 'k-' + (o.urunId ?? 'x') + '-' + (o.tutar ?? 0), stok: 'dusuldu', dusulen: 1, eksik: 0, durum: 'yeni', adet: 1, ...o });
const tyPaketi = (kalemler, o = {}) => ({
  id: 'trendyol-QA04', kanal: 'trendyol', siparisNo: 'QA04-TY-1', paketNo: 'QA04', tarih: '2026-11-10T09:00:00Z', durum: 'yeni', hamDurum: '',
  musteri: 'Test Alıcı', il: 'Kocaeli', ilce: 'Gölcük', toplam: kalemler.reduce((t, k) => t + k.tutar, 0),
  kaynak: 'api', stokDisi: false, ilkAktarim: '2026-11-10', sonAktarim: '2026-11-10', surum: 0,
  kargoFirma: 'DHL eCommerce Marketplace', gecmis: [{ tarih: '2026-11-11T08:00:00Z', durum: 'kargoda' }],
  fatura: { ad: 'Test Alıcı', adres: 'Test Mah. 1', il: 'Kocaeli', ilce: 'Gölcük' }, kalemler, ...o,
});
const gibVerisi = (paket) => {
  const a = fm.faturaAdaylari(finans(), [], [paket], undefined, SIMDI)[0];
  return { a, v: gp.gibFaturaVerisi(ft.taslakIcerigi(a)) };
};

/** Bağımsız referans (elle yazılmış değerler — kaynak: referans fatura görseli) */
const ZIGON_2700 = { birimFiyat: 3636.37, fiyat: 3636.37, iskontoOrani: 32.5, iskontoTutari: 1181.82, malHizmetTutari: 2454.55, kdvTutari: 245.45, matrah: 2454.55, kdv: 245.45, toplam: 2700 };
/** 2.500 TL: elle hesap — matrah 2500/1,1 = 2.272,73; oran 1500/4000 = %37,50; fiyat 2.272,73/0,625 ≈ 3.636,37; iskonto 1.363,64 */
const ZIGON_2500 = { birimFiyat: 3636.37, fiyat: 3636.37, iskontoOrani: 37.5, iskontoTutari: 1363.64, malHizmetTutari: 2272.73, kdvTutari: 227.27, matrah: 2272.73, kdv: 227.27, toplam: 2500 };

for (const [ad, ref, satis, satici, platform] of [
  ['2.700 TL (satıcı + Trendyol indirimi)', ZIGON_2700, 270000, 100000, 30000],
  ['2.500 TL (yalnız satıcı indirimi)', ZIGON_2500, 250000, 150000, 0],
]) {
  await test('QA04-FAT-REF-' + satis / 100, `Zigon ${ad}: GİB satırı ve toplamları referans faturayla kuruşu kuruşuna aynı`, async () => {
    const { a, v } = gibVerisi(tyPaketi([kalem({ urunId: 'zigon', ad: 'Zigon Sehpa', tutar: satis, kdvOrani: 10, saticiIndirimi: satici, kanalIndirimi: platform })]));
    assert.equal(a.taslak.kontroller.filter((k) => k.seviye === 'engel').length, 0, 'referans siparişte engel olmamalı: ' + JSON.stringify(a.taslak.kontroller.filter((k) => k.seviye === 'engel')));
    const s = v.malHizmetTable[0];
    for (const alan of ['birimFiyat', 'fiyat', 'iskontoOrani', 'iskontoTutari', 'malHizmetTutari', 'kdvTutari']) assert.equal(s[alan], ref[alan], alan);
    assert.equal(s.kdvOrani, 10);
    assert.equal(v.matrah, ref.matrah);
    assert.equal(v.hesaplanankdv, ref.kdv);
    assert.equal(v.odenecekTutar, ref.toplam);
    assert.equal(v.vergilerDahilToplamTutar, ref.toplam);
    assert.equal(v.malhizmetToplamTutari, ref.fiyat);
    assert.equal(v.toplamIskonto, ref.iskontoTutari);
    // Panelin kendi tutar dökümü de aynı (kuruş)
    assert.equal(a.toplam.matrah, Math.round(ref.matrah * 100));
    assert.equal(a.toplam.kdv, Math.round(ref.kdv * 100));
    assert.equal(a.toplam.genel, ref.toplam * 100);
  });
}

await test('QA04-FAT-REF-KARMA', 'Aynı siparişte %10 zigon + %20 Fissler (indirimli) + indirimsiz satır: oran başına matrah/KDV, satır ve belge toplamları tutarlı', async () => {
  const { a, v } = gibVerisi(tyPaketi([
    kalem({ urunId: 'zigon', ad: 'Zigon Sehpa', tutar: 270000, kdvOrani: 10, saticiIndirimi: 130000 }),
    kalem({ urunId: 'fissler', ad: 'Fissler Vitaquick Premium 6 L', tutar: 1200000, kdvOrani: 20, saticiIndirimi: 100000 }),
    kalem({ urunId: 'fissler', ad: 'Fissler Buhar Aparatı', tutar: 104900, kdvOrani: 20 }),
  ]));
  // Bağımsız beklenen: 12.000/1,2 = 10.000,00 (KDV 2.000,00); 1.049/1,2 = 874,17 (KDV 174,83); zigon 2.454,55 (245,45)
  const oranlar = Object.fromEntries(a.toplam.oranlar.map((o) => [o.oran, o]));
  assert.deepEqual({ m: oranlar[20].matrah, k: oranlar[20].kdv }, { m: 1000000 + 87417, k: 200000 + 17483 });
  assert.deepEqual({ m: oranlar[10].matrah, k: oranlar[10].kdv }, { m: 245455, k: 24545 });
  assert.equal(v.odenecekTutar, 15749);
  assert.equal(v.matrah, 13328.72);
  assert.equal(v.hesaplanankdv, 2420.28);
  // Fissler satırı: 13.000 → 12.000; oran %7,69; iskontolu gösterim portal kuralına uyar ya da net fiyata düşer — her iki durumda satır kendi içinde tutarlı
  for (const s of v.malHizmetTable) {
    assert.equal(Math.round((s.fiyat - s.iskontoTutari) * 100), Math.round(s.malHizmetTutari * 100), s.malHizmet + ': fiyat − iskonto = tutar');
    if (s.iskontoOrani) assert.equal(Math.round(s.fiyat * s.iskontoOrani), Math.round(s.iskontoTutari * 100), s.malHizmet + ': portalın kendi iskonto hesabı');
    assert.equal(Math.round(s.birimFiyat * s.miktar * 100), Math.round(s.fiyat * 100), s.malHizmet + ': birim × miktar');
  }
  const satirToplami = v.malHizmetTable.reduce((t, s) => t + Math.round(s.malHizmetTutari * 100), 0);
  assert.equal(satirToplami, Math.round(v.matrah * 100), 'satır tutarları toplamı = matrah');
  assert.equal(Math.round((v.matrah + v.hesaplanankdv) * 100), Math.round(v.odenecekTutar * 100), 'matrah + KDV = ödenecek');
  assert.equal(v.malHizmetTable[2].iskontoTutari, 0, 'indirimsiz satırda iskonto yok');
});

await test('QA04-FAT-REF-OZET', 'İndirimsiz siparişte onay özeti değişmez (QA-04 öncesi onaylar geçersiz olmaz); indirimli siparişte indirimsiz tutar onaylı içeriğe sabitlenir', async () => {
  const { a } = gibVerisi(tyPaketi([kalem({ urunId: 'fissler', ad: 'Fissler', tutar: 1429900, kdvOrani: 20 })]));
  const ic = ft.taslakIcerigi(a);
  assert.ok(!('brut' in ic.satirlar[0]), 'indirimsiz satırda brut yazılmaz');
  const { a: b } = gibVerisi(tyPaketi([kalem({ urunId: 'zigon', ad: 'Zigon', tutar: 270000, kdvOrani: 10, saticiIndirimi: 130000 })]));
  assert.equal(ft.taslakIcerigi(b).satirlar[0].brut, 400000);
  assert.ok(finansMod.TaslakIcerikSema.parse(ft.taslakIcerigi(b)).satirlar[0].brut === 400000, 'şema brut alanını korur (onaylı içerik)');
});

await test('QA04-FAT-REF-KDV-YOK', 'KDV oranı hiçbir kaynakta yoksa %20 VARSAYILMAZ: taslak onay engeli taşır', async () => {
  const f = finansMod.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [], tasiyicilar: [DHL], hbUrunler: {} });
  const a = fm.faturaAdaylari(f, [], [tyPaketi([kalem({ urunId: 'bilinmeyen', ad: 'KDV’siz ürün', tutar: 100000 })])], undefined, SIMDI)[0];
  assert.equal(a.satirlar[0].kdvKaynak, 'varsayilan');
  assert.ok(a.taslak.kontroller.some((k) => k.seviye === 'engel' && /kdv/i.test(k.kod + ' ' + (k.metin ?? ''))), JSON.stringify(a.taslak.kontroller.map((k) => [k.kod, k.seviye])));
});

await test('QA04-FAT-PROP-01', `Özellik tabanlı (tohum ${TOHUM}, 3.000 satır): iskontolu ya da net gösterim her zaman portal kurallarıyla tutarlı`, async () => {
  const g = uretici(TOHUM);
  let iskontolu = 0; let net = 0;
  for (let i = 0; i < 3000; i++) {
    const adet = g.sec([1, 1, 1, 2, 3, 5, 7]);
    const kdv = g.sec([0, 1, 10, 20]);
    const dahil = g.tam(1, 5_000_000);
    const brut = g.r() < 0.2 ? dahil : dahil + g.tam(1, 3_000_000);
    const s = fm.satirHesapla('x', adet, dahil, kdv);
    const isk = gp.satirIskontosu(s.haric, s.dahil, brut, adet);
    if (isk) {
      iskontolu++;
      assert.equal(isk.fiyat - isk.iskonto, s.haric, `#${i} fiyat − iskonto = matrah`);
      assert.equal(Math.round((isk.fiyat * isk.oran) / 100), isk.iskonto, `#${i} portal iskonto hesabı`);
      assert.equal(Math.round(isk.birimFiyat * adet * 100), isk.fiyat, `#${i} birim × adet`);
      assert.ok(isk.oran > 0 && isk.oran < 100, `#${i} oran`);
      assert.ok(Math.abs(isk.oran - ((brut - dahil) * 100) / brut) <= 0.005 + 1e-9, `#${i} oran indirimden sapmaz`);
    } else net++;
    // İçerik → GİB verisi: toplamlar satırlardan bağımsız olarak tutarlı
    const v = gp.gibFaturaVerisi({ kanal: 'web', siparisNo: 'P' + i, belgeTuru: 'e-arsiv', alici: { tip: 'bireysel', ad: 'A B', tckn: '11111111111', adres: 'x' },
      satirlar: [{ ad: 'x', adet, kdvOrani: kdv, dahil: s.dahil, haric: s.haric, kdv: s.kdv, ...(brut > dahil ? { brut } : {}) }],
      toplam: { matrah: s.haric, kdv: s.kdv, genel: s.dahil }, aciklama: 'x' });
    assert.equal(Math.round(v.malhizmetToplamTutari * 100) - Math.round(v.toplamIskonto * 100), Math.round(v.matrah * 100), `#${i} belge: toplam − iskonto = matrah`);
  }
  assert.ok(iskontolu > 1500, 'iskontolu gösterim çoğu indirimli satırda bulunmalı: ' + iskontolu);
  console.log(`        (iskontolu ${iskontolu}, net ${net})`);
});

await bitir('fatura-referans');
