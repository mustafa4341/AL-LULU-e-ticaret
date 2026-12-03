/**
 * AL LULU HOME — Yarı otomatik faturalandırma, 1. aşama: fatura taslağı, kontroller ve onay (03.12.2026).
 * Sentetik verilerle; GİB'e, pazaryerine, e-postaya ve canlı veritabanına dokunmaz.
 * Çalıştırma: node tests/fatura-taslak.mjs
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
process.env.VERI_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'fatura-taslak-'));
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

try {
  const finansMod = await yukle('/src/lib/finans.ts');
  const fm = await yukle('/src/lib/faturaMerkezi.ts');
  const ft = await yukle('/src/lib/faturaTaslak.ts');
  const fd = await yukle('/src/lib/finansDepo.ts');
  const SIMDI = Date.parse('2026-11-12T12:00:00Z');
  const finansYap = (ek = {}) => finansMod.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [], ...ek });

  /** Trendyol / Hepsiburada paketi (tutarlar kuruş) */
  const kalem = (o = {}) => ({ anahtar: 'k' + Math.random(), stok: 'dusuldu', dusulen: 1, eksik: 0, durum: 'yeni', urunId: 'u1', ad: 'Düdüklü Tencere', adet: 1, tutar: 1429900, ...o });
  const py = (o = {}) => {
    const kalemler = o.kalemler ?? [kalem()];
    return {
      id: 'trendyol-' + (o.paketNo ?? '900'), kanal: 'trendyol', siparisNo: '11861062951', paketNo: '900', tarih: '2026-11-10T09:00:00Z', durum: 'yeni', hamDurum: '',
      musteri: 'Ayşe Yılmaz', il: 'İstanbul', ilce: 'Kadıköy',
      toplam: kalemler.filter((k) => k.durum !== 'iptal').reduce((t, k) => t + k.tutar, 0),
      kaynak: 'api', stokDisi: false, ilkAktarim: '2026-11-10', sonAktarim: '2026-11-10', gecmis: [], surum: 0,
      fatura: { ad: 'Ayşe Yılmaz', adres: 'Moda Cad. 5', il: 'İstanbul', ilce: 'Kadıköy' },
      ...o, kalemler,
    };
  };
  /** Web siparişi (tutarlar TL) */
  const web = (o = {}) => ({
    no: 'AL-1001', token: 't', tarih: '2026-11-10T09:00:00Z', durum: 'odendi',
    musteri: { ad: 'Mehmet', soyad: 'Kaya', tel: '05550000000', eposta: 'm@ornek.test' },
    teslimat: { il: 'Ankara', ilce: 'Çankaya', adres: 'Atatürk Blv. 1' }, fatura: { tip: 'bireysel' },
    kalemler: [{ tip: 'urun', id: 'u1', ad: 'Buhar Aparatı', adet: 1, birimFiyat: 1049, indirim: 0, toplam: 1049, parcalar: [] }],
    urunlerToplami: 1049, setIndirimi: 0, sepetIndirimi: 0, kampanyaIndirimi: 0, kargo: 0, toplam: 1049, stokDusuldu: true,
    paytr: { ref: 'AL' + '0'.repeat(32), test: false, beklemeBitis: 0, sonuc: 'odendi' }, gecmis: [],
    ...o,
  });
  const aday = (f, w, p) => fm.faturaAdaylari(f ?? finansYap(), w ?? [], p ?? [], undefined, SIMDI);
  const kodlar = (a, seviye) => a.taslak.kontroller.filter((k) => !seviye || k.seviye === seviye).map((k) => k.kod);
  const TUM_KUTULAR = ft.ONAY_KUTULARI.map(([k]) => k);

  // Geçerli kontrol haneleriyle sentetik numaralar üretir (gerçek kişi/firma numarası kullanılmaz)
  const tcknUret = (ilk9) => {
    const d = [...ilk9].map(Number);
    const d10 = ((((d[0] + d[2] + d[4] + d[6] + d[8]) * 7 - (d[1] + d[3] + d[5] + d[7])) % 10) + 10) % 10;
    const d11 = (d.reduce((a, b) => a + b, 0) + d10) % 10;
    return ilk9 + d10 + d11;
  };
  const vknUret = (ilk9) => { for (let c = 0; c < 10; c++) if (ft.vknGecerli(ilk9 + c)) return ilk9 + c; throw new Error('üretilemedi'); };

  await test('Kimlik numaraları: TCKN/VKN kontrol hanesi; genel numara 11111111111 geçerli TCKN sayılmaz', () => {
    const t = tcknUret('123456789');
    assert.equal(ft.tcknGecerli(t), true);
    assert.equal(ft.tcknGecerli(t.slice(0, 10) + ((Number(t[10]) + 1) % 10)), false);
    assert.equal(ft.tcknGecerli('01234567890'), false, 'ilk hane 0 olamaz');
    assert.equal(ft.tcknGecerli(ft.GENEL_TCKN), false);
    const v = vknUret('123456789');
    assert.equal(ft.vknGecerli(v), true);
    assert.equal(ft.vknGecerli(v.slice(0, 9) + ((Number(v[9]) + 1) % 10)), false);
    assert.equal(ft.vknGecerli('12345'), false);
  });

  await test('1) Bireysel Trendyol siparişi: taslak hazır, engel yok, dört kutuyla onaylanabilir', () => {
    const a = aday(null, [], [py()])[0];
    assert.equal(a.taslak.durum, 'inceleme');
    assert.deepEqual(kodlar(a, 'engel'), []);
    assert.ok(kodlar(a).includes('tckn-genel'), 'TCKN bilinmiyor bilgisi');
    assert.equal(a.alici.tckn, ft.GENEL_TCKN);
    assert.equal(a.toplam.genel, 1429900);
    assert.equal(a.toplam.matrah + a.toplam.kdv, a.toplam.genel, 'KDV hariç + KDV = toplam (kuruş)');
    assert.equal(ft.onayDenetimi(a, a.taslak.ozet, TUM_KUTULAR), undefined);
    assert.match(ft.onayDenetimi(a, a.taslak.ozet, TUM_KUTULAR.slice(0, 3)), /dört kontrol/);
  });

  await test('2) Kurumsal Trendyol siparişi: vergi dairesi yoksa onay engellenir; tamamsa geçer', () => {
    const vkn = vknUret('987654321');
    const eksik = aday(null, [], [py({ fatura: { ad: 'Örnek Ltd', firma: 'Örnek Ltd', vergiNo: vkn, adres: 'Sanayi 1', il: 'Kocaeli', ilce: 'İzmit' } })])[0];
    assert.equal(eksik.alici.tip, 'kurumsal');
    assert.equal(eksik.taslak.durum, 'eksik');
    assert.ok(kodlar(eksik, 'engel').includes('vd-yok'));
    assert.match(ft.onayDenetimi(eksik, eksik.taslak.ozet, TUM_KUTULAR), /eksik\/hatalı/);
    const tam = aday(null, [], [py({ fatura: { ad: 'Örnek Ltd', firma: 'Örnek Ltd', vergiNo: vkn, vergiDairesi: 'İzmit', adres: 'Sanayi 1', il: 'Kocaeli', ilce: 'İzmit' } })])[0];
    assert.deepEqual(kodlar(tam, 'engel'), []);
    assert.equal(tam.alici.tckn, undefined, 'kurumsalda TCKN yazılmaz');
    const bozuk = aday(null, [], [py({ fatura: { firma: 'X', vergiNo: vkn.slice(0, 9) + ((Number(vkn[9]) + 1) % 10), vergiDairesi: 'İzmit', adres: 'A' } })])[0];
    assert.ok(kodlar(bozuk, 'uyari').includes('vkn-kontrol'));
  });

  await test('3) Farklı fatura ve teslimat adresi: bilgilendirilir, fatura adresi kullanılır', () => {
    const a = aday(null, [], [py({ fatura: { ad: 'Ayşe Yılmaz', adres: 'Yahya Kaptan 3', il: 'Kocaeli', ilce: 'İzmit' } })])[0];
    assert.equal(a.adresFarkli, true);
    assert.ok(kodlar(a, 'bilgi').includes('adres-farkli'));
    assert.equal(a.alici.il, 'Kocaeli');
    assert.match(a.teslimat.yer, /Kadıköy/);
  });

  await test('4) Hepsiburada: fatura adresi gelmediyse teslimat adresi uydurulmaz, onay engellenir; düzeltmeyle açılır', () => {
    const hb = py({ kanal: 'hepsiburada', id: 'hepsiburada-1', fatura: { ad: 'Ali Veli' } });
    const a = aday(null, [], [hb])[0];
    assert.equal(a.alici.adres, '');
    assert.equal(a.taslak.durum, 'eksik');
    assert.ok(kodlar(a, 'engel').includes('fatura-adresi'));
    const f = finansYap({ faturaTaslaklari: [{ anahtar: a.anahtar, duzeltme: { adres: 'Bağdat Cad. 9', il: 'İstanbul', ilce: 'Kadıköy' } }] });
    const b = aday(f, [], [hb])[0];
    assert.equal(b.alici.adres, 'Bağdat Cad. 9');
    assert.equal(b.taslak.durum, 'inceleme');
    assert.equal(b.taslak.duzeltildi, true);
    assert.deepEqual(b.eksikler, [], 'eski "eksikler" alanı da düzeltmeden sonra boşalır');
  });

  await test('5) Web kartlı ödeme: taslak oluşur, tutar siparişle aynı; 6) ödenmemiş havale listeye girmez', () => {
    const a = aday(null, [web()], [])[0];
    assert.equal(a.kanal, 'web');
    assert.equal(a.toplam.genel, 104900);
    assert.deepEqual(kodlar(a, 'engel'), []);
    const havale = web({ no: 'AL-1002', durum: 'odeme-bekliyor', paytr: undefined });
    assert.equal(aday(null, [havale], []).length, 0, 'ödenmemiş havale faturalanmaz');
    const iptal = web({ no: 'AL-1003', durum: 'iptal' });
    assert.equal(aday(null, [iptal], []).length, 0, 'iptal sipariş faturalanmaz');
  });

  await test('Web: satırlar sipariş toplamını tutmuyorsa onay engellenir', () => {
    const a = aday(null, [web({ toplam: 1100 })], [])[0];
    assert.ok(kodlar(a, 'engel').includes('tutar-farki'));
    assert.equal(a.taslak.durum, 'eksik');
  });

  await test('7) Satıcı kuponu ve 8) platform kuponu: tutar indirimli; Trendyol bilgi, Hepsiburada uyarı', () => {
    const tyK = aday(null, [], [py({ kalemler: [kalem({ tutar: 1300000, saticiIndirimi: 50000, kanalIndirimi: 79900 })] })])[0];
    assert.equal(tyK.toplam.genel, 1300000, 'Trendyol faturalanacak tutar = kanalın paket tutarı (iki indirim de düşülmüş)');
    assert.ok(kodlar(tyK, 'bilgi').includes('satici-indirimi'));
    assert.ok(kodlar(tyK, 'bilgi').includes('kanal-indirimi'));
    assert.deepEqual(kodlar(tyK, 'engel'), []);
    const hbK = aday(null, [], [py({ kanal: 'hepsiburada', id: 'hepsiburada-2', kalemler: [kalem({ tutar: 199900, kanalIndirimi: 20000 })] })])[0];
    assert.ok(kodlar(hbK, 'uyari').includes('kanal-indirimi'), 'HB kuralı doğrulanmadı: kullanıcıya teyit ettirilir');
  });

  await test('9) Farklı KDV oranları: her kalemin vergisi ayrı, oran bazında toplanır; sipariş anındaki oran önceliklidir', () => {
    const a = aday(null, [], [py({ kalemler: [kalem({ tutar: 120000, kdvOrani: 20 }), kalem({ urunId: 'u2', ad: 'Kitap', tutar: 110000, kdvOrani: 10 })] })])[0];
    assert.deepEqual(a.toplam.oranlar.map((o) => o.oran), [20, 10]);
    assert.equal(a.satirlar[0].kdv, 20000);
    assert.equal(a.satirlar[1].kdv, 10000);
    assert.equal(a.satirlar[0].kdvKaynak, 'siparis');
    const v = aday(null, [], [py()])[0];
    assert.equal(v.satirlar[0].kdvKaynak, 'varsayilan');
    assert.ok(kodlar(v, 'uyari').includes('kdv-varsayilan'), 'KDV oranı kayıtlı değilse uyarılır');
  });

  await test('10) Birden fazla ürün ve adet: birim fiyat KDV hariç, toplam kuruş kaybetmez', () => {
    const a = aday(null, [], [py({ kalemler: [kalem({ adet: 3, tutar: 299700, kdvOrani: 20 }), kalem({ urunId: 'u2', adet: 2, tutar: 99800, kdvOrani: 20 })] })])[0];
    assert.equal(a.satirlar[0].adet, 3);
    assert.equal(a.toplam.genel, 399500);
    assert.equal(a.satirlar.reduce((t, s) => t + s.haric + s.kdv, 0), 399500);
  });

  await test('11) Kısmi iptal: iptal kalem faturaya alınmaz, bilgilendirilir; tutar farkı engel değil uyarı', () => {
    const p = py({ kalemler: [kalem({ tutar: 100000, kdvOrani: 20 }), kalem({ urunId: 'u2', tutar: 50000, kdvOrani: 20, durum: 'iptal' })] });
    p.toplam = 150000; // kanal paketi iptalden önceki tutarla bildirmiş olabilir
    const a = aday(null, [], [p])[0];
    assert.equal(a.satirlar.length, 1);
    assert.equal(a.toplam.genel, 100000);
    assert.ok(kodlar(a, 'bilgi').includes('kismi-iptal'));
    assert.ok(kodlar(a, 'uyari').includes('tutar-farki-kanal'));
    assert.deepEqual(kodlar(a, 'engel'), []);
  });

  await test('Trendyol: tüm kalemler satışta iken taslak toplamı paket tutarından farklıysa onay engellenir', () => {
    const p = py();
    p.toplam = 1400000;
    assert.ok(kodlar(aday(null, [], [p])[0], 'engel').includes('tutar-farki'));
  });

  await test('12) Bölünmüş paket: aynı siparişin iki paketi ayrı taslak, ikisinde de bilgi', () => {
    const l = aday(null, [], [py({ paketNo: '901', id: 'trendyol-901' }), py({ paketNo: '902', id: 'trendyol-902' })]);
    assert.equal(l.length, 2);
    assert.notEqual(l[0].anahtar, l[1].anahtar);
    for (const a of l) assert.ok(kodlar(a, 'bilgi').includes('bolunmus-paket'));
  });

  await test('14) Mükerrer fatura: kesilmiş siparişte onay verilemez, durum iletim aşamasına geçer', () => {
    const p = py();
    const f = finansYap({ faturalar: [{ id: '11111111-1111-4111-8111-111111111111', kanal: 'trendyol', kayit: p.id, siparisNo: p.siparisNo, no: 'GIB2026000000001', tarih: '2026-11-11', alici: 'Ayşe', matrah: 1, kdv: 1, toplam: 2, olusturma: '2026-11-11T10:00:00Z' }] });
    const a = aday(f, [], [p])[0];
    assert.equal(a.taslak.durum, 'iletilecek');
    assert.match(ft.onayDenetimi(a, a.taslak.ozet, TUM_KUTULAR), /zaten kayıtlı/);
  });

  await test('16) Maskeli kimlik numarası uydurulmaz: bilinmiyor sayılır (genel numara); bozuk TCKN onayı engeller', () => {
    const m = aday(null, [], [py({ fatura: { ad: 'Ayşe', adres: 'A', tckn: '12*******90' } })])[0];
    assert.equal(m.alici.tckn, ft.GENEL_TCKN);
    assert.equal(m.alici.tcknBilinmiyor, true);
    const b = aday(null, [], [py({ fatura: { ad: 'Ayşe', adres: 'A', tckn: '12345678901' } })])[0];
    assert.ok(kodlar(b, 'engel').includes('tckn-gecersiz'));
    const g = aday(null, [], [py({ fatura: { ad: 'Ayşe', adres: 'A', tckn: tcknUret('234567891') } })])[0];
    assert.equal(g.alici.tcknBilinmiyor, false);
    assert.deepEqual(kodlar(g, 'engel'), []);
  });

  await test('17) Onaydan sonra sipariş değişirse onay düşer ("degisti"); aynı içerikte onay geçerli kalır', () => {
    const p = py();
    const a = aday(null, [], [p])[0];
    const onay = { tarih: '2026-11-11T10:00:00Z', ozet: a.taslak.ozet, surum: 1, icerik: ft.taslakIcerigi(a) };
    const f = finansYap({ faturaTaslaklari: [{ anahtar: a.anahtar, onay, surum: 1 }] });
    assert.equal(aday(f, [], [p])[0].taslak.durum, 'onayli');
    const degisen = py({ fatura: { ...p.fatura, adres: 'Moda Cad. 7' } });
    const d = aday(f, [], [degisen])[0];
    assert.equal(d.taslak.durum, 'degisti');
    assert.match(ft.onayDenetimi(d, a.taslak.ozet, TUM_KUTULAR), /incelerken değişti/, 'eski ekrandaki özetle onay verilemez (iki sekme)');
  });

  await test('Süre: 4+ gün uyarı, 7+ gün güçlü uyarı; kesilmiş faturada süre uyarısı yok', () => {
    const p = py({ tarih: '2026-11-01T09:00:00Z' });
    const a = aday(null, [], [p])[0];
    assert.ok(a.taslak.kontroller.some((k) => k.kod === 'sure' && /7 gün içinde/.test(k.mesaj)));
    const yeni = aday(null, [], [py({ tarih: '2026-11-12T08:00:00Z' })])[0];
    assert.ok(!kodlar(yeni).includes('sure'));
  });

  await test('Düzeltme formu: yalnız değişen alanlar izlenir; hatalı TCKN/VKN reddedilir', () => {
    const a = aday(null, [], [py()])[0];
    const form = (o) => (ad) => ({ tip: 'bireysel', ad: a.alici.ad, tckn: '', firma: '', vergiDairesi: '', vergiNo: '', adres: a.alici.adres, il: a.alici.il, ilce: a.alici.ilce, ...o })[ad];
    const r = ft.duzeltmeOku(form({ adres: 'Yeni Adres 1' }), a.alici);
    assert.deepEqual(r.degisenler.map((d) => d.alan), ['adres']);
    assert.equal(r.degisenler[0].eski, 'Moda Cad. 5');
    assert.equal(ft.duzeltmeOku(form({}), a.alici).degisenler.length, 0);
    assert.throws(() => ft.duzeltmeOku(form({ tckn: '123' }), a.alici), /11 haneli/);
    assert.throws(() => ft.duzeltmeOku(form({ tip: 'kurumsal', vergiNo: '12' }), a.alici), /10 ya da 11/);
    const k = ft.duzeltmeOku(form({ tip: 'kurumsal', firma: 'Ö Ltd', vergiNo: vknUret('111222333'), vergiDairesi: 'Kadıköy' }), a.alici);
    assert.deepEqual(k.degisenler.map((d) => d.alan).sort(), ['firma', 'tip', 'vergiDairesi', 'vergiNo']);
  });

  await test('Depo: onay sürümlenir, aynı içerikte ikinci onay yeni sürüm açmaz; başka sekmede düzeltme varsa reddedilir', async () => {
    const a = aday(null, [], [py()])[0];
    const g = { ozet: a.taslak.ozet, icerik: ft.taslakIcerigi(a), beklenenDuzeltme: '{}', kaydeden: 'yonetici' };
    const t1 = await fd.faturaTaslagiOnayla(a.anahtar, g);
    const t2 = await fd.faturaTaslagiOnayla(a.anahtar, g);
    assert.equal(t1.onay.surum, 1);
    assert.equal(t2.onay.surum, 1, 'çift tıklama / iki sekme: tek onay');
    await fd.faturaTaslagiDuzelt(a.anahtar, { duzeltme: { adres: 'Moda Cad. 7' }, degisenler: [{ alan: 'adres', eski: 'Moda Cad. 5', yeni: 'Moda Cad. 7' }], neden: 'Müşteri bildirdi', kaydeden: 'yonetici' });
    await assert.rejects(() => fd.faturaTaslagiOnayla(a.anahtar, g), /başka bir sekmede/);
    const f = await fd.finansOku();
    const kayit = f.faturaTaslaklari.find((x) => x.anahtar === a.anahtar);
    assert.equal(kayit.iz.length, 1);
    assert.equal(kayit.iz[0].neden, 'Müşteri bildirdi');
    assert.equal(aday(f, [], [py()])[0].taslak.durum, 'degisti', 'düzeltme eski onayı düşürür');
    await assert.rejects(() => fd.faturaTaslagiDuzelt(a.anahtar, { duzeltme: {}, degisenler: [{ alan: 'ad', eski: 'a', yeni: 'b' }], neden: '' }), /nedenini/);
  });

  await test('Taslak resmî fatura değildir: onay fatura kaydı oluşturmaz; fatura kaydedilince taslak içeriği silinir, ikinci onay reddedilir', async () => {
    const p = py({ id: 'trendyol-777', paketNo: '777', siparisNo: '777' });
    const a = aday(null, [], [p])[0];
    await fd.faturaTaslagiOnayla(a.anahtar, { ozet: a.taslak.ozet, icerik: ft.taslakIcerigi(a), beklenenDuzeltme: '{}' });
    let f = await fd.finansOku();
    assert.equal(f.faturalar.filter((x) => x.siparisNo === '777').length, 0, 'onay ciroya/faturaya girmez');
    assert.ok(f.faturaTaslaklari.find((x) => x.anahtar === a.anahtar).onay.icerik);
    await fd.faturaKaydet({ kanal: 'trendyol', kayit: p.id, siparisNo: '777', no: 'GIB2026000000777', tarih: '2026-11-11', alici: 'Ayşe', matrah: a.toplam.matrah, kdv: a.toplam.kdv, toplam: a.toplam.genel });
    f = await fd.finansOku();
    const t = f.faturaTaslaklari.find((x) => x.anahtar === a.anahtar);
    assert.equal(t.onay.icerik, undefined, 'kesilen faturanın taslak içeriği yer kaplamaz');
    assert.equal(t.onay.ozet, a.taslak.ozet, 'özet ve onay izi kalır');
    await assert.rejects(() => fd.faturaTaslagiOnayla(a.anahtar, { ozet: 'x'.repeat(64), icerik: ft.taslakIcerigi(a), beklenenDuzeltme: '{}' }), /zaten kayıtlı/);
    await assert.rejects(() => fd.faturaTaslakOnayiniKaldir(a.anahtar, 'deneme'), /geri alınamaz/);
  });

  await test('Eski sürüm uyumu: faturaTaslaklari alanı olmayan finans kaydı okunur; bilinmeyen alanlar korunur', () => {
    const f = finansMod.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [], yeniAlan: { x: 1 } });
    assert.deepEqual(f.faturaTaslaklari, []);
    assert.deepEqual(f.yeniAlan, { x: 1 });
  });
} finally {
  await vite.close();
}
console.log(`\n${gecen} geçti, ${kalan} kaldı`);
process.exit(kalan ? 1 : 0);
