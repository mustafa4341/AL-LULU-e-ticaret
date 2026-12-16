/**
 * AL LULU HOME — QA-03 (03.12.2026) yönetim paneli yeniden yapılandırma testleri.
 * Tek menü / tek sahip kuralı, eski adresler, gelir vergisi tarifesi, kesinti kırılımı, hedef fiyat, çift gider kaydı,
 * ve panelde ürün bulma. Dış ağa çıkmaz, canlı veriye dokunmaz.
 * Çalıştırma: node tests/qa03-kabul.mjs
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
process.env.VERI_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'qa03-kabul-'));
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
const yukle = (p) => vite.ssrLoadModule(p);
const oku = (p) => fs.readFileSync(path.join(kok, p), 'utf8');
const panelDosyalari = () => {
  const l = [];
  const gez = (d) => { for (const x of fs.readdirSync(path.join(kok, d), { withFileTypes: true })) x.isDirectory() ? gez(d + '/' + x.name) : /\.(astro|ts)$/.test(x.name) && l.push(d + '/' + x.name); };
  gez('src/pages/yonetim');
  return l;
};
/** Metni içeren panel sayfaları (src/pages/yonetim altında, kısa ad) */
const iceren = (re) => panelDosyalari().filter((p) => re.test(oku(p))).map((p) => p.replace('src/pages/yonetim/', '')).sort();

try {
  const nav = await yukle('/src/lib/panelNavigasyon.ts');
  const u = (p) => new URL('https://x.test' + p);

  await test('Menü: yedi ana bölüm, hiçbir adres iki yerde değil, her adresin sayfası var ve kendi menü satırını seçer', () => {
    assert.deepEqual(nav.ANA_MENU.map((m) => m.ad), ['İş Merkezi', 'Siparişler', 'Ürün ve Stok', 'Satış Kanalları', 'Finans ve Belgeler', 'Mağaza Görünümü', 'Ayarlar']);
    const alt = Object.entries(nav.ALT_MENU).flatMap(([bolum, l]) => l.map((x) => ({ bolum, ...x })));
    assert.equal(new Set(alt.map((x) => x.adres)).size, alt.length, 'aynı adres iki menü satırında');
    for (const x of alt) {
      const yol = x.adres.split('?')[0].replace('/yonetim', '');
      const aday = ['src/pages/yonetim' + yol + '.astro', 'src/pages/yonetim' + yol + '/index.astro', 'src/pages/yonetim' + yol.replace(/\/[^/]+$/, '/[id]') + '.astro'];
      assert.ok(aday.some((p) => fs.existsSync(path.join(kok, p))), x.adres + ' sayfası yok');
      const k = nav.panelKonumu(u(x.adres));
      assert.equal(k.alt?.adres, x.adres, x.adres + ' kendi satırını seçmiyor');
      assert.equal(k.bolum, x.bolum);
      assert.ok(x.ikon, x.ad + ' simgesiz');
    }
  });

  await test('Eski adresler: taşınan her ekran yeni sahibine, parametreleriyle gider; yeni adresler yönlenmez', () => {
    const bekle = {
      '/yonetim/siparisler/kanallar': '/yonetim/kanallar',
      '/yonetim/siparisler/kanallar?gorunum=eslestirme': '/yonetim/kanallar/eslestirme',
      '/yonetim/siparisler/kanallar?gorunum=fiyatlar': '/yonetim/fiyatlar/kurallar',
      '/yonetim/siparisler/kanallar?eslestirme=trendyol': '/yonetim/kanallar/eslestirme?kanal=trendyol',
      '/yonetim/siparisler/trendyol-ilanlar?buybox=1': '/yonetim/kanallar/ilanlar/trendyol?buybox=1',
      '/yonetim/siparisler/hepsiburada-ilanlar': '/yonetim/kanallar/ilanlar/hepsiburada',
      '/yonetim/siparisler/trendyol-urunler?urun=a': '/yonetim/kanallar/ilanlar/yeni/trendyol?urun=a',
      '/yonetim/siparisler/hepsiburada-urunler': '/yonetim/kanallar/ilanlar/yeni/hepsiburada',
      '/yonetim/siparisler/trendyol-iade-soru': '/yonetim/siparisler/iadeler?kanal=trendyol',
      '/yonetim/siparisler/hepsiburada-iade-soru': '/yonetim/siparisler/iadeler?kanal=hepsiburada',
      '/yonetim/finans?sekme=giderler&ay=2026-11': '/yonetim/finans/giderler?ay=2026-11',
      '/yonetim/finans?sekme=raporlar': '/yonetim/finans/raporlar',
      '/yonetim/finans?sekme=vergi': '/yonetim/finans/vergi',
      '/yonetim/finans?sekme=belgeler': '/yonetim/siparisler/hazirlik/belgeler',
      '/yonetim/finans?sekme=trendyol': '/yonetim/finans/hakedis?kanal=trendyol',
      '/yonetim/finans/hepsiburada': '/yonetim/finans/hakedis?kanal=hepsiburada',
      '/yonetim/finans/hepsiburada?urun=x&fiyat=100': '/yonetim/fiyatlar/hepsiburada/hesaplayici?urun=x&fiyat=100',
      '/yonetim/site-duzeni?bolum=kargo': '/yonetim/ayarlar?bolum=kargo',
    };
    for (const [eski, yeni] of Object.entries(bekle)) assert.equal(nav.eskiAdres(u(eski)), yeni, eski);
    for (const x of Object.values(nav.ALT_MENU).flat()) assert.equal(nav.eskiAdres(u(x.adres)), undefined, x.adres + ' yönleniyor');
  });

  await test('Ara katman: yönlendirme rol denetiminden sonra; GET 302, form gönderimi 307 (gövde korunur)', () => {
    const s = oku('src/middleware.ts');
    assert.match(s, /eskiAdres/);
    assert.ok(/302/.test(s) && /307/.test(s), '302/307 ayrımı yok');
  });

  await test('Tek sahip: her işlemin formu tek ekranda', () => {
    assert.deepEqual(iceren(/value="gider-ekle"|'gider-ekle'/), ['finans/giderler.astro']);
    assert.deepEqual(iceren(/value="tahsilat-ekle"/), ['finans/hakedis.astro']);
    assert.deepEqual(iceren(/name="eylem" value="trendyol-al"/), ['finans/hakedis.astro']);
    assert.deepEqual(iceren(/value="fiyat-kurali"|'fiyat-kurali'/), ['fiyatlar/kurallar.astro']);
    assert.deepEqual(iceren(/value="web-ayar"/), ['fiyatlar/kurallar.astro']);
    assert.deepEqual(iceren(/value="hb-ayar"/), ['fiyatlar/kurallar.astro']);
    assert.deepEqual(iceren(/'iade-onayla'|value="iade-onayla"/), ['siparisler/iadeler.astro']);
    assert.deepEqual(iceren(/value="soru-cevapla"/), ['siparisler/sorular.astro']);
    assert.deepEqual(iceren(/name="kritikVarsayilan"/), ['urunler/stok.astro']);
    assert.deepEqual(iceren(/value="kargo-kaydet"/), ['ayarlar.astro']);
    assert.deepEqual(iceren(/name=\{'web_' \+ u\.id\}/), ['fiyatlar.astro'], 'web fiyatı yalnız Fiyatlandırma’da');
    assert.deepEqual(iceren(/value=\{`tek-gonder:/), ['fiyatlar.astro'], 'kanala fiyat gönderme yalnız Fiyatlandırma’da');
  });

  await test('Ürün ekranları fiyat değiştirmez: hızlı düzenlemede fiyat alanı yok, kayıtlı ürünün fiyatı salt okunur', () => {
    const liste = oku('src/pages/yonetim/urunler/index.astro');
    assert.doesNotMatch(liste, /name="fiyat"|name="oncekiFiyat"/);
    assert.match(oku('src/pages/yonetim/urunler/[id].astro'), /readonly/);
    for (const p of ['trendyol', 'hepsiburada']) assert.doesNotMatch(oku(`src/pages/yonetim/kanallar/ilanlar/${p}.astro`), /value="fiyat-gonder"|value="takip"/);
  });

  await test('Sol menü tek kaynaktan: sayfa içinde ikinci finans menüsü yok', () => {
    assert.ok(!fs.existsSync(path.join(kok, 'src/components/yonetim/FinansNav.astro')));
    assert.deepEqual(iceren(/FinansNav/), []);
    assert.match(oku('src/layouts/Yonetim.astro'), /panelNavigasyon/);
  });

  const gv = await yukle('/src/lib/gelirVergisi.ts');
  await test('Gelir vergisi: artan oranlı 2026 tarifesi (sabit oran yok); zararda 0; tarifesi olmayan yılda tahmin yok', () => {
    const tl = (n) => n * 100;
    assert.equal(gv.gelirVergisi('2026', 0), 0);
    assert.equal(gv.gelirVergisi('2026', tl(-5000)), 0);
    assert.equal(gv.gelirVergisi('2026', tl(100_000)), tl(15_000));
    assert.equal(gv.gelirVergisi('2026', tl(190_000)), tl(28_500));
    assert.equal(gv.gelirVergisi('2026', tl(400_000)), tl(70_500));
    assert.equal(gv.gelirVergisi('2026', tl(1_000_000)), tl(232_500));
    assert.equal(gv.gelirVergisi('2026', tl(5_300_000)), tl(1_737_500));
    assert.equal(gv.gelirVergisi('2026', tl(6_300_000)), tl(2_137_500));
    assert.equal(gv.gelirVergisi('2027', tl(100_000)), undefined);
    assert.doesNotMatch(oku('src/lib/gelirVergisi.ts'), /0\.25|2500\b/, 'sabit %25 kalmamalı');
  });

  const sd = await yukle('/src/lib/satisDefteri.ts');
  const fin = await yukle('/src/lib/finans.ts');
  const { finansYap } = { finansYap: (ek = {}) => fin.FinansSema.parse({
    belgeler: [], giderler: [], trendyol: [], olaylar: [], hbUrunler: { u1: { kategori: 'elle', desi: 3, kdv: 20, maliyet: 500000 } },
    maliyetGecmisi: { u1: [{ an: '2026-01-01T00:00:00Z', maliyet: 500000 }] }, ...ek }) };
  const magaza = { urunler: [{ id: 'u1', marka: 'M', kisaAd: 'Tencere', teknik: [], sku: 'S1', kategoriler: [], gorseller: [] }], setler: [], kategoriler: [], site: { kargo: { ucret: 60, ucretsizEsik: 1000 } } };
  const ty = (no, gun, tutar) => ({ id: 'ty-' + no, kanal: 'trendyol', siparisNo: no, tarih: gun + 'T09:00:00Z', durum: 'teslim-edildi', hamDurum: '', toplam: tutar,
    kalemler: [{ anahtar: 'k', stok: 'dusuldu', dusulen: 1, eksik: 0, durum: 'teslim-edildi', urunId: 'u1', ad: 'Tencere', adet: 1, tutar }], kaynak: 'api', stokDisi: false, ilkAktarim: gun, sonAktarim: gun, gecmis: [] });

  await test('Kesinti kırılımı: komisyon + kargo + hizmet, toplam kesintiye kuruşu kuruşuna eşit', () => {
    const finans = finansYap({ trendyol: [
      { id: 'TY-1', tarih: '2026-11-10', brut: 1350000, indirim: 0, iade: 0, komisyon: 48601, hizmet: 1199, kargo: 12007, diger: 0, stopaj: 11250 },
      { id: 'TY-2', tarih: '2026-11-11', brut: 999900, indirim: 0, iade: 0, komisyon: 33333, hizmet: 1201, kargo: 9999, diger: 0, stopaj: 8332 },
    ] });
    const d = sd.satisDefteri({ webSiparisleri: [], pazaryeriSiparisleri: [ty('1', '2026-11-10', 1350000), ty('2', '2026-11-11', 999900)], magaza, finans, kanalDurumuBul: () => 'canli' });
    const o = sd.faaliyetOzeti(d, [], '2026-11-01', '2026-11-30');
    assert.ok(o.karliKesinti > 0);
    assert.equal(o.karliKomisyon + o.karliKargo + o.karliHizmet, o.karliKesinti);
  });

  await test('Ürün net kâr belgesi: ürün satırları toplamı, gider payı ve net kâr ekrandaki faaliyet kârıyla kuruşu kuruşuna aynı; bilgisi eksik satış kâra katılmaz', async () => {
    const fd = await yukle('/src/lib/finansDisari.ts');
    const finans = finansYap({
      giderler: [{ id: '11111111-1111-4111-8111-111111111111', tarih: '2026-11-12', kategori: 'reklam', not: 'x', tutar: 100001, olusturma: '2026-11-12T00:00:00Z' },
        { id: '22222222-2222-4222-8222-222222222222', tarih: '2026-11-13', kategori: 'kargo', not: 'web kargo', tutar: 50000, olusturma: '2026-11-13T00:00:00Z' }],
      trendyol: [
        { id: 'TY-1', tarih: '2026-11-10', brut: 1350000, indirim: 0, iade: 0, komisyon: 48601, hizmet: 1199, kargo: 12007, diger: 0, stopaj: 11250 },
        { id: 'TY-2', tarih: '2026-11-11', brut: 999900, indirim: 0, iade: 0, komisyon: 33333, hizmet: 1201, kargo: 9999, diger: 0, stopaj: 8332 },
      ],
    });
    const iki = { ...magaza, urunler: [...magaza.urunler, { ...magaza.urunler[0], id: 'u2', kisaAd: 'Tava', sku: 'S2' }] };
    const s2 = ty('2', '2026-11-11', 999900); s2.kalemler[0].urunId = 'u2'; s2.kalemler[0].ad = 'Tava';
    const d = sd.satisDefteri({ webSiparisleri: [], pazaryeriSiparisleri: [ty('1', '2026-11-10', 1350000), s2], magaza: iki, finans, kanalDurumuBul: () => 'canli' });
    const [urun, yol] = fd.urunNetKarTablolari(finans, d, '2026-11-01', '2026-11-30', iki);
    const o = sd.faaliyetOzeti(d, finans.giderler, '2026-11-01', '2026-11-30');
    const b = urun.satirlar[0]; const k = (ad) => b.findIndex((x) => x.startsWith(ad));
    const satirlar = urun.satirlar.slice(1, -1); const toplam = urun.satirlar.at(-1);
    assert.equal(toplam[0], 'TOPLAM');
    const kurus = (x) => Math.round(Number(x || 0) * 100);
    assert.equal(kurus(toplam[k('NET KÂR')]), o.faaliyetKari);
    assert.equal(satirlar.reduce((t, r) => t + kurus(r[k('Genel gider payı')]), 0), o.faaliyetGideri, 'gider payı kuruş kaybetmez');
    assert.equal(o.faaliyetGideri, 100001, 'web kargo faturası ikinci kez düşülmez');
    assert.equal(satirlar.reduce((t, r) => t + kurus(r[k('KDV hariç gelir')]), 0), o.kdvHaricGelir);
    const tava = satirlar.find((r) => r[0] === 'M Tava');
    assert.equal(tava[k('NET KÂR')], '', 'maliyeti eksik üründe net kâr yazılmaz');
    assert.ok(kurus(tava[k('Bilgisi eksik gelir')]) > 0);
    for (const r of satirlar.filter((x) => x[k('Ürün kârı')] !== '')) assert.equal(
      kurus(r[k('KDV hariç gelir')]) - kurus(r[k('Bilgisi eksik gelir')]) - kurus(r[k('Alış maliyeti')]) - kurus(r[k('Komisyon')]) - kurus(r[k('Kargo')]) - kurus(r[k('Hizmet')]),
      kurus(r[k('Ürün kârı')]), r[0] + ' satırı toplamı tutmuyor');
    const y = Object.fromEntries(yol.satirlar.map((r) => [r[0], r[1]]));
    assert.equal(kurus(y['TOPLAM NET KÂR']), o.faaliyetKari);
    const [kanalli] = fd.urunNetKarTablolari(finans, d, '2026-11-01', '2026-11-30', iki, 'trendyol');
    assert.equal(kurus(kanalli.satirlar.at(-1)[k('Genel gider payı')]), 0, 'kanal dosyasında genel gider dağıtılmaz');
  });

  await test('Fatura ve teslimat adresi ayrı: il/ilçe karışmaz, farklı adres işaretlenir', async () => {
    const fm = await yukle('/src/lib/faturaMerkezi.ts');
    const webS = (fatura) => ({ no: 'W1', token: 't', tarih: '2026-11-10T09:00:00Z', durum: 'teslim-edildi', musteri: { ad: 'A', soyad: 'B', tel: '1' }, teslimat: { il: 'Erzurum', ilce: 'Yakutiye', adres: 'Teslim Sok. 1' },
      fatura: { tip: 'bireysel', ...fatura }, kalemler: [{ tip: 'urun', id: 'u1', ad: 'Tencere', adet: 1, toplam: 120, birimFiyat: 120, indirim: 0, parcalar: [] }], urunlerToplami: 120, setIndirimi: 0, sepetIndirimi: 0, kargo: 0, toplam: 120, stokDusuldu: true, gecmis: [{ tarih: '2026-11-10T09:00:00Z', durum: 'odendi' }] });
    const bul = (w, p) => fm.faturaAdaylari(finansYap(), w, p)[0];
    const ayni = bul([webS({})], []);
    assert.equal(ayni.adresFarkli, false); assert.equal(ayni.alici.il, 'Erzurum');
    const ayri = bul([webS({ adres: 'Fatura Mah. 5 Nilüfer/Bursa' })], []);
    assert.equal(ayri.adresFarkli, true); assert.equal(ayri.alici.il, undefined, 'teslimat ili fatura adresine yazılmaz'); assert.match(ayri.teslimat.yer, /Erzurum/);
    const p = { ...ty('9', '2026-11-10', 100000), musteri: 'Teslim Alan', il: 'Erzurum', ilce: 'Yakutiye', fatura: { ad: 'Fatura Kişisi', adres: 'Fatura Mah. 5', il: 'Bursa', ilce: 'Nilüfer' } };
    const pf = bul([], [p]);
    assert.deepEqual([pf.alici.il, pf.alici.ilce, pf.alici.ad, pf.adresFarkli], ['Bursa', 'Nilüfer', 'Fatura Kişisi', true]);
    const pe = bul([], [{ ...p, fatura: { adres: 'Fatura Mah. 5' } }]);
    assert.equal(pe.alici.il, undefined, 'fatura ili gelmediyse teslimat ili uydurulmaz');
    for (const x of ['src/lib/trendyolApi.ts', 'src/lib/hepsiburadaApi.ts']) assert.doesNotMatch(oku(x).split('EtiketBilgisi(')[1]?.slice(0, 900) ?? '', /invoiceAddress/, 'etiket fatura adresini okumaz');
  });

  await test('Hazırlama düğmesi üç kanalda tek adla; etiket barkod okuyucu olmadan basılır', () => {
    for (const p of ['src/lib/siparisMerkezi.ts', 'src/components/yonetim/SiparisCalismaPaneli.astro']) { assert.match(oku(p), /Hazırlamaya Başla/); assert.doesNotMatch(oku(p), /Toplamaya Başla|Hazırlamaya Al\b|Kargoya Hazırla \(/); }
    const h = oku('src/pages/yonetim/siparisler/hazirlik.astro');
    assert.match(h, /Etiketi yazdır/); assert.match(h, /Barkod okuyucuyla kontrol/); assert.doesNotMatch(h, />Barkodla paketle</);
    // Toplu etiket ekranı ortak etiket servisini kullanır; Hepsiburada etiket bilgisi o serviste okunur (kargo etiketi birleşmesi)
    assert.match(oku('src/pages/yonetim/siparisler/hazirlik/etiketler.astro'), /kargoEtiketleriHazirla/, 'toplu etiket ortak servisten gelir');
    assert.match(oku('src/lib/kargoEtiket.ts'), /hbEtiketBilgisi\(/, 'toplu etikette Hepsiburada var');
  });

  await test('Vergi tahmini: dönem vergisi kümülatif farktır, stopaj mahsubu gerçekleşen kesintidir', () => {
    const finans = finansYap({ trendyol: [{ id: 'TY-1', tarih: '2026-11-10', brut: 1350000, indirim: 0, iade: 0, komisyon: 48600, hizmet: 1200, kargo: 12000, diger: 0, stopaj: 11250 }] });
    const d = sd.satisDefteri({ webSiparisleri: [], pazaryeriSiparisleri: [ty('1', '2026-11-10', 1350000)], magaza, finans, kanalDurumuBul: () => 'canli' });
    const yil = gv.gelirVergisiTahmini(finans, d, '2026-01-01', '2026-12-31');
    const kasim = gv.gelirVergisiTahmini(finans, d, '2026-11-01', '2026-11-30');
    const ekim = gv.gelirVergisiTahmini(finans, d, '2026-10-01', '2026-10-31');
    assert.equal(yil.stopaj, 11250);
    assert.equal(yil.kalan, Math.max(0, yil.vergi - 11250));
    assert.equal(kasim.donemVergisi, yil.vergi, 'tek satış kasımda: dönem vergisi yıl vergisine eşit');
    assert.equal(ekim.donemVergisi, 0);
  });

  await test('Hedef kâr fiyatı: bulunan fiyat hedef marjı sağlar, 5 TL altı sağlamaz', async () => {
    const t = await yukle('/src/lib/hepsiburadaTarife.ts');
    const g = { oranBp: 1500, desi: 3, kargoFirmasi: 'aras', islemBedeli: 1000, hizmetBedeli: 0, stopajBp: 100, urunKdv: 20, maliyet: 500000 };
    const f = t.marjFiyati(g, 0.1);
    assert.ok(f > 0);
    assert.ok(t.satisHesabi({ ...g, fiyat: f }).marj >= 0.1);
    assert.ok(t.satisHesabi({ ...g, fiyat: f - 500 }).marj < 0.1);
    assert.equal(t.marjFiyati({ ...g, maliyet: undefined }, 0.1), undefined, 'maliyetsiz üründe fiyat önerilmez');
  });

  await test('QA3-F02 çift gider: aynı form iki kez gönderilirse tek kayıt; aynı anahtarla farklı içerik reddedilir; ayrı form ayrı kayıt', async () => {
    const fd = await yukle('/src/lib/finansDepo.ts');
    const anahtar = '11111111-1111-4111-8111-111111111111';
    const gider = { tarih: '2026-12-01', kategori: 'paket', not: 'Koli', tutar: 48000 };
    await fd.giderEkle(gider, undefined, anahtar);
    await fd.giderEkle(gider, undefined, anahtar);
    assert.equal((await fd.finansOku()).giderler.length, 1);
    await assert.rejects(fd.giderEkle({ ...gider, tutar: 99999 }, undefined, anahtar));
    await fd.giderEkle(gider, undefined, '22222222-2222-4222-8222-222222222222');
    assert.equal((await fd.finansOku()).giderler.length, 2, 'aynı tutarlı ikinci gerçek gider engellenmez');
  });

  await test('QA3-F01 kanal kapsamı: rapor bağlantıları kanalı taşır; kanal dosyasında genel gider ve faaliyet kârı yok', () => {
    const rapor = oku('src/pages/yonetim/finans/rapor.ts');
    assert.match(rapor, /kanal: kanalSec/);
    assert.match(rapor, /kanalSec \? \[\] : f\.giderler/);
    assert.match(oku('src/pages/yonetim/finans/karlilik.astro'), /kanal \? \{ kanal \} : \{\}/);
    const merkez = oku('src/pages/yonetim/finans/raporlar.astro');
    assert.match(merkez, /kanal && d\.kanalli \? \{ kanal \} : \{\}/);
    assert.match(merkez, /tur: 'zip'.*kanalli: false/);
    assert.match(merkez, /Tüm kanallar \(kanala ayrılamaz\)/);
    const s = fin.finansRaporSecimi(new URLSearchParams('baslangic=2026-11-01&bitis=2026-11-30&kanal=trendyol'));
    assert.equal(s.kanal, 'trendyol');
    const bozuk = fin.finansRaporSecimi(new URLSearchParams('baslangic=2026-11-01&bitis=2026-11-30&kanal=uydurma'));
    assert.ok(bozuk.hatalar.length > 0, 'geçersiz kanal sessizce "tümü" olmaz');
  });

  await test('Gün sonu: nakit çıkışı yokken eksi sıfır üretmez', async () => {
    const om = await yukle('/src/lib/onMuhasebe.ts');
    const o = om.gunSonu([], []);
    assert.ok(Object.is(o.nakitCikis, 0), 'nakitCikis -0 olmamalı');
  });

  await test('Panelde ürün bulma: kimlik, kod, SKU, barkod veya birebir ad; benzer ad tahmin edilmez', async () => {
    const { urunBulucu } = await yukle('/src/lib/urunBul.ts');
    const urunler = [
      { id: 'a', marka: 'Fissler', ad: 'Vitaquick Düdüklü', kisaAd: 'Vitaquick 6 L', sku: 'FS-1', teknik: [['Barkod (EAN)', '4009209401232']], gorseller: [], kategoriler: [] },
      { id: 'b', marka: 'Tefal', ad: 'Duetto Tava', kisaAd: 'Duetto 24', sku: 'TF-2', teknik: [], gorseller: [], kategoriler: [] },
    ];
    const bul = urunBulucu(urunler);
    assert.equal(bul({ urunId: 'b' })?.id, 'b');
    assert.equal(bul({ kodlar: ['4009209401232'] })?.id, 'a');
    assert.equal(bul({ kodlar: [undefined, 'fs 1'] })?.id, 'a', 'kod yazımı boşluk/tire farkına duyarsız');
    assert.equal(bul({ ad: 'TEFAL Duetto 24' })?.id, 'b');
    assert.equal(bul({ ad: 'Vitaquick' }), undefined, 'kısmi ad eşleşmez');
    assert.equal(bul({ kodlar: [''], ad: '' }), undefined);
  });

  await test('Görsel dil: ürün listeleyen ekranlar ortak fotoğraflı hücreyi kullanır', () => {
    const beklenen = ['finans/alis.astro', 'finans/cetele.astro', 'finans/faturalar.astro', 'finans/hakedis.astro', 'finans/karlilik.astro', 'finans/maliyet-gecmisi.astro', 'fiyatlar/kurallar.astro', 'index.astro',
      'kanallar/eslestirme.astro', 'kanallar/ilanlar/hepsiburada.astro', 'kanallar/ilanlar/trendyol.astro', 'kanallar/ilanlar/yeni/hepsiburada.astro', 'kanallar/ilanlar/yeni/trendyol.astro', 'kanallar/senkron.astro',
      'setler.astro', 'siparisler/hazirlik.astro', 'siparisler/iadeler.astro', 'siparisler/sorular.astro', 'urunler/index.astro', 'urunler/stok.astro', 'urunler/toplu.astro'].sort();
    const var_ = iceren(/<UrunHucre/);
    for (const p of beklenen) assert.ok(var_.includes(p), p + ' fotoğraflı ürün hücresi kullanmıyor');
  });
} finally {
  await vite.close();
}
console.log(`\nSonuç: ${gecen} geçti, ${kalan} başarısız.`);
process.exitCode = kalan ? 1 : 0;
