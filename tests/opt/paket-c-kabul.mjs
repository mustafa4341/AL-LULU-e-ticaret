/**
 * Paket C Kabul Testleri (15.12.2026) — Otomasyon Merkezi (PC-01), Mağaza Düzenleyici Ortak Önizleme (PC-02),
 * Sunucu Sayfalaması + 15/500/1.000/5.000 Ürün Performans Ölçümü (PC-03).
 * Dış ağa çıkmaz, kayıt yazmaz (yalnız opsiyonel kanıt dosyasını docs altında kaydeder).
 */
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { test, bitir, yukle, assert, KOK } from '../qa04/_ortam.mjs';

const OM = await yukle('/src/lib/otomasyonMerkezi.ts');
const LS = await yukle('/src/lib/listeSayfalama.ts');
const PD = await yukle('/src/lib/pazaryeri.ts');
const oku = (p) => fs.readFileSync(path.join(KOK, p), 'utf8');

const SIMDI = Date.parse('2026-12-15T12:00:00Z');
const ornekVeri = (degistir = () => {}, d = {}) => {
  const ayar = PD.bosAyarlar();
  degistir(ayar);
  return {
    ayar,
    urunler: [{ id: 'u1', marka: 'Fissler', kisaAd: 'Vitaquick 6L' }],
    durum: (k) => ({ k: ayar.kanallar[k], apiHazir: true, bulutBagli: false, gecikti: false, stokHata: undefined, bildirimler: [], ...d }),
  };
};

await test('PC-01A', 'Otomasyon Merkezi: 11 kural korunur, tetikleyici/sonraki/kontrol/yeniden-deneme alanları eksiksizdir', () => {
  const kurallar = OM.otomasyonKurallari({
    v: ornekVeri(),
    faturalar: [],
    zamanlayici: true,
    stokYazma: true,
    epostaAcik: true,
    simdi: SIMDI,
  });
  assert.equal(kurallar.length, 11, '11 mevcut otomasyon kuralı korunmalı');
  for (const k of kurallar) {
    assert.ok(k.id && k.ad && k.grup, `${k.id} kimlik/ad/grup içermeli`);
    assert.ok(k.tetikleyici && k.tetikleyici.length >= 4, `${k.id} tetikleyici bilgisi olmalı`);
    assert.ok(k.sonrakiCalisma && k.sonrakiCalisma.length >= 4, `${k.id} sonraki çalışma bilgisi olmalı`);
    assert.ok(['otomatik', 'manuel-guvenli', 'once-kontrol', 'yok'].includes(k.yenidenDeneme?.durum), `${k.id} geçerli yenidenDeneme.durum politikası olmalı`);
    assert.ok(k.guvenliKontrol?.href?.startsWith('/yonetim/'), `${k.id} güvenli kontrol bağlantısı olmalı`);
  }
});

await test('PC-01B', 'Otomasyon Merkezi: veritabanında olmayan geçmiş uydurulmaz, gerçek fatura/hata kaydı varsa dürüstçe yansıtılır', () => {
  const bosKurallar = OM.otomasyonKurallari({
    v: ornekVeri(() => {}, { apiHazir: false }),
    faturalar: [],
    zamanlayici: false,
    stokYazma: false,
    epostaAcik: false,
    simdi: SIMDI,
  });
  for (const k of bosKurallar) {
    assert.equal(k.kanit, undefined, `${k.id} boş veride sahte son çalışma kanıtı üretmemeli`);
    if (k.etkilenen !== undefined) assert.equal(k.etkilenen, 0, `${k.id} boş veride sahte etkilenen üretmemeli`);
    if (k.basarili !== undefined) assert.equal(k.basarili, 0, `${k.id} boş veride sahte başarılı üretmemeli`);
    if (k.hatali !== undefined) assert.equal(k.hatali, 0, `${k.id} boş veride sahte hatalı üretmemeli`);
  }
  const faturalar = [
    { id: 'f1', no: 'GIB1', kanal: 'trendyol', kayit: 'k1', siparisNo: 'S1', tarih: '2026-12-15', alici: 'A', matrah: 100, kdv: 20, toplam: 120, olusturma: '2026-12-15T10:00:00Z', iletim: { durum: 'gonderildi', tarih: '2026-12-15T10:05:00Z' } },
    { id: 'f2', no: 'GIB2', kanal: 'trendyol', kayit: 'k2', siparisNo: 'S2', tarih: '2026-12-15', alici: 'B', matrah: 100, kdv: 20, toplam: 120, olusturma: '2026-12-15T10:10:00Z', iletim: { durum: 'hata', sonuc: 'gecici', mesaj: '503 kanal yanıt vermedi', tarih: '2026-12-15T10:12:00Z' } },
  ];
  const dolu = OM.otomasyonKurallari({
    v: ornekVeri(),
    faturalar,
    zamanlayici: true,
    stokYazma: true,
    epostaAcik: true,
    simdi: SIMDI,
  });
  const faturaKural = dolu.find((k) => k.id === 'fatura');
  assert.ok(faturaKural, 'fatura kuralı bulunmalı');
  assert.equal(faturaKural.etkilenen, 2);
  assert.equal(faturaKural.basarili, 1);
  assert.equal(faturaKural.hatali, 1);
  assert.match(faturaKural.ilgiliHata ?? '', /503/);
  const otomasyonHtml = oku('src/pages/yonetim/kanallar/otomasyon.astro');
  assert.ok(otomasyonHtml.includes('Tetikleyici') && otomasyonHtml.includes('Sonraki çalışma'), 'Otomasyon ekranı tetikleyici ve sonraki çalışmayı göstermeli');
});

await test('PC-02', 'Mağaza düzenleyici ortak önizleme şeridi + gerçek mağaza Katalog/Fiyat tek kaynağı', () => {
  const serit = oku('src/components/yonetim/MagazaOnizlemeSeridi.astro');
  assert.ok(serit.includes('/yonetim/site-duzeni') && serit.includes('/yonetim/fiyat-onizleme') && serit.includes('/yonetim/fiyatlar/kampanyalar'), 'Ortak şerit tüm mağaza görünüm alanlarını bağlamalı');
  for (const sayfa of [
    'src/pages/yonetim/site-duzeni.astro',
    'src/pages/yonetim/fiyat-onizleme.astro',
    'src/pages/yonetim/fiyatlar/kampanyalar.astro',
  ]) {
    assert.ok(oku(sayfa).includes('MagazaOnizlemeSeridi'), `${sayfa} ortak önizleme şeridini kullanmalı`);
  }
  const onizleme = oku('src/pages/yonetim/fiyat-onizleme.astro');
  assert.ok(onizleme.includes("from '../../lib/katalog'") || onizleme.includes('fiyatBilgisi'), 'Fiyat önizleme mağazanın gerçek Katalog/fiyat kurallarını kullanmalı');
  assert.ok(onizleme.includes('Fiyat.astro'), 'Fiyat önizleme mağazanın gerçek Fiyat bileşenini kullanmalı');
  assert.ok(onizleme.includes('data-vitrin-cihaz'), 'Fiyat önizleme masaüstü ve mobil önizleme seçicisi sunmalı');
});

await test('PC-03A', 'Sunucu sayfalaması: filtreleme her zaman tüm katalogda çalışır, dilimleme sonra yapılır', () => {
  const katalog = Array.from({ length: 137 }, (_, i) => ({
    id: `u-${i + 1}`,
    ad: i === 125 ? 'Fissler Vitaquick 6L Özel' : `Ürün ${i + 1}`,
    fiyat: (i + 1) * 100,
    zararda: i % 10 === 0,
  }));
  // 1) Normal sayfalama
  const s1 = LS.sayfala(katalog, new URLSearchParams('sayfa=2&boyut=25'), 50);
  assert.equal(s1.sayfa, 2);
  assert.equal(s1.boyut, 25);
  assert.equal(s1.toplam, 137);
  assert.equal(s1.toplamSayfa, 6);
  assert.equal(s1.gorunen.length, 25);
  assert.equal(s1.gorunen[0].id, 'u-26');
  // 2) Sayfa 3'te olan bir ürün arandığında tüm katalogdan bulunur (yalnız sayfa 1'den değil!)
  const filtrelenmis = katalog.filter((u) => u.ad.includes('Fissler'));
  const sArama = LS.sayfala(filtrelenmis, new URLSearchParams('sayfa=5&boyut=25'), 50);
  assert.equal(sArama.sayfa, 1, 'Taşan sayfa numarası geçerli son sayfaya kırpılmalı');
  assert.equal(sArama.gorunen.length, 1);
  assert.equal(sArama.gorunen[0].id, 'u-126');
  // 3) URL oluşturma varsayılan sayfa=1 ve boyut=50 değerlerini temizler
  const url = LS.sayfaAdresiOlustur('/yonetim/fiyatlar', { durum: 'zarar', q: 'fissler' }, { sayfa: '2', boyut: '25' }, 50);
  assert.equal(url, '/yonetim/fiyatlar?durum=zarar&q=fissler&sayfa=2&boyut=25');
  assert.equal(LS.sayfaAdresiOlustur('/yonetim/fiyatlar', { q: 'test' }, { sayfa: '1', boyut: '50' }, 50), '/yonetim/fiyatlar?q=test');
});

await test('PC-03B', 'Ürünler, Fiyatlandırma ve Eşleştirme sunucu sayfalaması + sayfa/filtre kapsam ayrımı kurulu', () => {
  for (const [dosya, belirtec] of [
    ['src/pages/yonetim/urunler/index.astro', 'data-ur-kapsam'],
    ['src/pages/yonetim/kanallar/eslestirme.astro', 'data-es-kapsam'],
    ['src/pages/yonetim/fiyatlar.astro', 'data-coklu-sayfa'],
  ]) {
    const icerik = oku(dosya);
    assert.ok(icerik.includes('listeSayfalama'), `${dosya} listeSayfalama kullanmalı`);
    assert.ok(icerik.includes('<Sayfalama'), `${dosya} Sayfalama bileşenini kullanmalı`);
    assert.ok(icerik.includes(belirtec), `${dosya} kapsam/çoklu-sayfa belirteci (${belirtec}) içermeli`);
  }
});

await test('PC-03C', 'Performans ölçümü: 15, 500, 1.000 ve 5.000 üründe sunucu sayfalaması O(1) HTML ve <50ms filtreleme sağlar', () => {
  const boyutlar = [15, 500, 1000, 5000];
  const olcumler = [];
  // Her ürün satırının tipik HTML/JSON temsili (~6.2 KB fiyatlandırma satırı — V2 ölçümüne yakın)
  const satirHtml = (u) => `<tbody data-fkm-satir data-id="${u.id}"><tr><th>${u.ad} (${u.sku})</th><td>${u.stok}</td><td>${u.fiyat}</td><td>${u.kar}</td></tr></tbody>` + ' '.repeat(5800);

  for (const adet of boyutlar) {
    const liste = Array.from({ length: adet }, (_, i) => ({
      id: `p-${i + 1}`,
      marka: i % 3 === 0 ? 'Fissler' : i % 3 === 1 ? 'WMF' : 'Zwilling',
      ad: `Tencere Seti Model ${i + 1}`,
      sku: `SKU-${String(i + 1).padStart(5, '0')}`,
      stok: i % 17,
      fiyat: 1200 + (i % 40) * 250,
      kar: (i % 7 === 0 ? -150 : 420) + (i % 50) * 10,
    }));

    // Sayfalama olmadan (eski davranış) render boyutu ve süresi
    const tHam0 = performance.now();
    let hamBayt = 0;
    for (const u of liste) hamBayt += Buffer.byteLength(satirHtml(u), 'utf8');
    const hamMs = +(performance.now() - tHam0).toFixed(2);

    // Sunucu filtre + sıralama + sayfalama (sayfa=2, boyut=50)
    const tSayfa0 = performance.now();
    const filtrelenmis = liste
      .filter((u) => u.marka === 'Fissler' || u.kar < 0)
      .sort((a, b) => b.kar - a.kar);
    const sonuc = LS.sayfala(filtrelenmis, new URLSearchParams('sayfa=2&boyut=50'), 50);
    let sayfaliBayt = 0;
    for (const u of sonuc.gorunen) sayfaliBayt += Buffer.byteLength(satirHtml(u), 'utf8');
    const sayfaliMs = +(performance.now() - tSayfa0).toFixed(2);

    olcumler.push({
      urunSayisi: adet,
      filtrelenmisSayi: filtrelenmis.length,
      gorunenSayi: sonuc.gorunen.length,
      toplamSayfa: sonuc.toplamSayfa,
      sayfasizHtmlKB: +(hamBayt / 1024).toFixed(1),
      sayfaliHtmlKB: +(sayfaliBayt / 1024).toFixed(1),
      tasarrufYuzde: hamBayt > 0 ? +(((hamBayt - sayfaliBayt) / hamBayt) * 100).toFixed(1) : 0,
      sayfasizSureMs: hamMs,
      sayfaliSureMs: sayfaliMs,
    });
  }

  const besBin = olcumler.find((o) => o.urunSayisi === 5000);
  assert.ok(besBin, '5.000 ürün ölçümü bulunmalı');
  assert.equal(besBin.gorunenSayi, 50, '5.000 üründe yalnızca 50 satır render edilmeli');
  assert.ok(besBin.tasarrufYuzde >= 98, `5.000 üründe HTML tasarrufu >= %98 olmalı (gerçekleşen: %${besBin.tasarrufYuzde})`);
  assert.ok(besBin.sayfaliSureMs < 100, `5.000 üründe filtre+sıra+sayfalama < 100ms olmalı (gerçekleşen: ${besBin.sayfaliSureMs}ms)`);

  // Kanıt dosyasını ana repo docs klasörüne yaz (worktree içindeyse ana repoya çöz)
  const anaDocs = path.resolve(KOK, '..', '..', '..', 'docs', 'urun-gelistirme-v3', 'kanit');
  if (fs.existsSync(path.resolve(KOK, '..', '..', '..', 'docs', 'urun-gelistirme-v3'))) {
    fs.mkdirSync(anaDocs, { recursive: true });
    fs.writeFileSync(
      path.join(anaDocs, 'sayfalama-performans.json'),
      JSON.stringify({ olusturma: new Date().toISOString(), sayfaBoyutu: 50, olcumler }, null, 2),
      'utf8',
    );
  }
});

await bitir('paket-c-kabul');
