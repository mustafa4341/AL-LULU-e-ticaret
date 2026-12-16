/**
 * AL LULU HOME — QA-04 (03.12.2026) kabul testleri: maliyet geçmişi ve toplu maliyet, eski fatura stok kilidi, PayTR gerçek kesinti /
 * taksit / karta iade, kampanya-kupon-özel komisyon hesabı, pazaryerinde sanal set satışı, indirim ölçümü.
 * Dış ağa çıkmaz (PayTR yanıtları taklit edilir), canlı veriye dokunmaz; kayıtlar geçici klasöre yazılır.
 * Çalıştırma: node tests/qa04-kabul.mjs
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
const kok = fs.mkdtempSync(path.join(os.tmpdir(), 'qa04-kabul-'));
process.env.VERI_KLASORU = kok;
process.env.TZ = 'Europe/Istanbul';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(pathToFileURL(path.join(repo, 'package.json')).href);
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const vite = await createServer({ root: repo, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });

let gecen = 0; let kalan = 0;
async function test(ad, fn) {
  try { await fn(); gecen++; console.log(`  PASS  ${ad}`); } catch (e) { kalan++; console.error(`  FAIL  ${ad}\n        → ${e.stack}`); }
}
const finansYolu = path.join(kok, 'finans', 'kayitlar.json');
const finansSifirla = (ek = {}) => {
  fs.mkdirSync(path.dirname(finansYolu), { recursive: true });
  fs.writeFileSync(finansYolu, JSON.stringify({ belgeler: [], giderler: [], trendyol: [], olaylar: [], ...ek }));
};

try {
  const F = await vite.ssrLoadModule('/src/lib/finans.ts');
  const depo = await vite.ssrLoadModule('/src/lib/finansDepo.ts');
  const TM = await vite.ssrLoadModule('/src/lib/topluMaliyet.ts');
  const O = await vite.ssrLoadModule('/src/lib/onMuhasebe.ts');
  const PT = await vite.ssrLoadModule('/src/lib/paytr.ts');
  const KI = await vite.ssrLoadModule('/src/lib/kartIadesi.ts');
  const SM = await vite.ssrLoadModule('/src/lib/siparisMerkezi.ts');
  const K = await vite.ssrLoadModule('/src/lib/kampanya.ts');
  const PY = await vite.ssrLoadModule('/src/lib/pazaryeri.ts');
  const SK = await vite.ssrLoadModule('/src/lib/setKalem.ts');
  const SI = await vite.ssrLoadModule('/src/lib/setIlan.ts');
  const SEN = await vite.ssrLoadModule('/src/lib/pazaryeriSenkron.ts');
  const TG = await vite.ssrLoadModule('/src/lib/topluGuncelleme.ts');
  const DF = await vite.ssrLoadModule('/src/lib/satisDefteri.ts');

  const U1 = '11111111-1111-4111-8111-111111111111';
  const U2 = '22222222-2222-4222-8222-222222222222';
  const U3 = '33333333-3333-4333-8333-333333333333';
  /** Geçerli EAN-13 (12 hane + GS1 kontrol hanesi) */
  const ean = (on12) => on12 + (10 - ([...on12].reverse().reduce((t, r, i) => t + Number(r) * (i % 2 === 0 ? 3 : 1), 0) % 10)) % 10;
  const urun = (id, { gtin, ...ek } = {}) => ({ id, marka: 'QA', kisaAd: id, sku: 'SKU-' + id, fiyat: 1000, stok: 10, durum: 'yayinda', kategoriler: [], gorseller: [],
    teknik: gtin ? [['Barkod (EAN)', gtin]] : [], sepetteIndirim: 0, ...ek });

  await test('Finans şema sürümü 7: eski sürüm yeni alanları silemesin diye yükseltildi', () => {
    assert.equal(F.FINANS_SEMA_SURUMU, 7);
    const f = F.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [] });
    assert.deepEqual([f.hakedisDagitimlari, f.hakedisKesintileri], [[], []]);
    assert.deepEqual([f.kampanyalar, f.kartIadeleri, f.paytrIslemleri], [[], [], {}]);
  });

  // ───────────── Maliyet geçmişi ─────────────
  await test('Maliyet değişmese de doğrulanmış kaydı olmayan ürüne ilk kayıt açılır; ikinci kez açılmaz', () => {
    const f = F.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [], hbUrunler: { a: { kategori: 'elle', kdv: 20, maliyet: 25000 } } });
    depo.gecmisleriIsle(f, { a: 25000 }, {});
    assert.equal(f.maliyetGecmisi.a.length, 1);
    assert.equal(f.maliyetGecmisi.a[0].maliyet, 25000);
    depo.gecmisleriIsle(f, { a: 25000 }, {});
    assert.equal(f.maliyetGecmisi.a.length, 1, 'tekrar kayıt açılmaz');
  });

  await test('Geçmiş tarihli alış faturası YALNIZ kendi ürünlerine, mal giriş gününden itibaren maliyet yazar', () => {
    const f = F.FinansSema.parse({
      belgeler: [], giderler: [], trendyol: [], olaylar: [],
      hbUrunler: { a: { kategori: 'elle', kdv: 20, maliyet: 30000 }, b: { kategori: 'elle', kdv: 20, maliyet: 99900 } },
      maliyetGecmisi: { b: [{ an: '2026-11-01T00:00:00.000Z', maliyet: 99900 }] },
    });
    const fatura = F.AlisFaturasiSema.parse({ id: U1, tedarikciId: U2, no: 'EAA1', tarih: '2026-11-24', malGirisTarihi: '2026-11-23', olusturma: '',
      ...O.alisToplamla([{ urunId: 'a', ad: 'A', adet: 2, birimNet: 25000, kdvOrani: 20 }], 0), ekMaliyet: 0 });
    assert.deepEqual(depo.alisMaliyetleriniIsle(f, fatura, { a: 2 }, true, () => 'elle'), ['a']);
    assert.equal(f.maliyetGecmisi.b.length, 1, 'faturada olmayan ürüne kayıt yazılmaz');
    const k = f.maliyetGecmisi.a.at(-1);
    assert.equal(k.an, '2026-11-22T21:00:00.000Z', 'mal giriş günü (İstanbul 00:00)');
    assert.equal(k.maliyet, 25000);
    assert.equal(F.maliyetBul(f, 'a', Date.parse('2026-11-23T10:00:00Z')).maliyet, 25000);
    assert.equal(F.maliyetBul(f, 'a', Date.parse('2026-11-22T10:00:00Z')).maliyet, undefined, 'mal girişinden önceki satış eksik kalır');
  });

  await test('Geçmiş faturadan sonra girilmiş daha yeni maliyet ezilmez; fatura gününe ayrı kayıt düşer', () => {
    const f = F.FinansSema.parse({
      belgeler: [], giderler: [], trendyol: [], olaylar: [], hbUrunler: { a: { kategori: 'elle', kdv: 20, maliyet: 40000 } },
      maliyetGecmisi: { a: [{ an: '2026-12-01T00:00:00.000Z', maliyet: 40000 }] },
    });
    const fatura = F.AlisFaturasiSema.parse({ id: U1, tedarikciId: U2, no: 'EAA2', tarih: '2026-11-20', olusturma: '',
      ...O.alisToplamla([{ urunId: 'a', ad: 'A', adet: 1, birimNet: 30000, kdvOrani: 20 }], 0), ekMaliyet: 0 });
    depo.alisMaliyetleriniIsle(f, fatura, { a: 1 }, true, () => 'elle');
    assert.equal(f.hbUrunler.a.maliyet, 40000, 'kart maliyeti korunur');
    assert.equal(F.maliyetBul(f, 'a', Date.parse('2026-11-25T10:00:00Z')).maliyet, 30000);
    assert.equal(F.maliyetBul(f, 'a', Date.parse('2026-12-02T10:00:00Z')).maliyet, 40000);
  });

  await test('Eski fatura stok kilidi: geçmiş tarihli faturada onaysız stok artırımı reddedilir; kilit en fazla bir kez kapanır', async () => {
    const fatura = F.AlisFaturasiSema.parse({ id: U3, tedarikciId: U2, no: 'ESKI-1', tarih: '2026-11-24', olusturma: '', durum: 'taslak',
      ...O.alisToplamla([{ urunId: 'a', ad: 'A', adet: 3, birimNet: 25000, kdvOrani: 20 }], 0), ekMaliyet: 0 });
    finansSifirla({ alisFaturalari: [fatura] });
    await assert.rejects(depo.alisFaturasiOnayla(U3, { a: 5 }, false, () => 'elle', { stokPolitikasi: 'stoga-ekle' }), /geçmiş tarihli/);
    const r = await depo.alisFaturasiOnayla(U3, { a: 5 }, false, () => 'elle', { stokPolitikasi: 'stoga-ekle', gecmisStokOnay: true });
    assert.equal(r.stogaEklenecek, true);
    assert.equal(await depo.alisStogaIslendiIsaretle(U3), true);
    assert.equal(await depo.alisStogaIslendiIsaretle(U3), false, 'ikinci kez işaretlenemez → stok ikinci kez artmaz');
    await assert.rejects(depo.alisFaturasiOnayla(U3, { a: 5 }, false, () => 'elle'), /zaten onaylandı/);
  });

  await test('Varsayılan onay stoğa dokunmaz (eski fatura)', async () => {
    const fatura = F.AlisFaturasiSema.parse({ id: U1, tedarikciId: U2, no: 'ESKI-2', tarih: '2026-11-24', olusturma: '', durum: 'taslak',
      ...O.alisToplamla([{ urunId: 'a', ad: 'A', adet: 3, birimNet: 25000, kdvOrani: 20 }], 0), ekMaliyet: 0 });
    finansSifirla({ alisFaturalari: [fatura] });
    const r = await depo.alisFaturasiOnayla(U1, { a: 5 }, false, () => 'elle');
    assert.equal(r.stogaEklenecek, false);
    assert.equal(r.fatura.stokPolitikasi, 'dokunma');
  });

  // ───────────── Toplu maliyet (Excel) ─────────────
  const m1 = { urunler: [urun('u1', { fiyat: 1100, gtin: ean('869000000001') }), urun('u2', { fiyat: 650 })] };
  const fBos = F.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [], hbUrunler: { u1: { kategori: 'elle', kdv: 20, maliyet: 25000 } } });
  await test('Excel: KDV dahil tutar ayrıştırılır, boş satır atlanır, tutarsız iki tutar ve ileri tarih reddedilir', () => {
    const sablon = TM.maliyetSablonu(m1, fBos);
    assert.equal(sablon.length, 3);
    const B = TM.MALIYET_SABLON_BASLIK;
    const satir = (o) => B.map((b) => o[b] ?? '');
    const r = TM.topluMaliyetOnizle([[...B],
      satir({ 'Ürün kodu': 'u1', 'Yeni birim maliyet (KDV dahil TL)': '300', 'Geçerlilik başlangıç tarihi': '24.11.2026', 'Gerekçe / Fatura no': 'EAA2026000000019' }),
      satir({ 'Ürün kodu': 'u2' }),
    ], m1, fBos);
    assert.deepEqual(r.hatalar, []);
    assert.equal(r.atlanan, 1);
    assert.deepEqual([r.satirlar[0].yeniMaliyet, r.satirlar[0].gecerlilik, r.satirlar[0].kaynakBirim], [25000, '2026-11-24', 'kdv-dahil']);
    const hatali = TM.topluMaliyetOnizle([[...B],
      satir({ 'Ürün kodu': 'u1', 'Yeni birim maliyet (KDV hariç TL)': '250', 'Yeni birim maliyet (KDV dahil TL)': '400', 'Geçerlilik başlangıç tarihi': '2026-11-24', 'Gerekçe / Fatura no': 'Fatura 1' }),
      satir({ 'Ürün kodu': 'u2', 'Yeni birim maliyet (KDV hariç TL)': '541,67', 'Geçerlilik başlangıç tarihi': '2999-01-01', 'Gerekçe / Fatura no': 'Fatura 2' }),
      satir({ 'Ürün kodu': 'yok', 'Yeni birim maliyet (KDV hariç TL)': '10', 'Geçerlilik başlangıç tarihi': '2026-11-24', 'Gerekçe / Fatura no': 'Fatura 3' }),
    ], m1, fBos);
    assert.equal(hatali.hatalar.length, 3);
  });

  await test('Toplu onay: tarihçe yazılır, daha yeni kayıt varsa kart maliyeti ezilmez, gerekçesiz/ileri tarih reddedilir', async () => {
    finansSifirla({ hbUrunler: { u1: { kategori: 'elle', kdv: 20, maliyet: 25000 } }, maliyetGecmisi: { u2: [{ an: '2026-12-01T00:00:00.000Z', maliyet: 60000 }] } });
    await assert.rejects(depo.topluMaliyetGecerlilikDuzelt([{ urunId: 'u1', gecerlilik: '2026-11-23', maliyet: 25000, gerekce: 'x' }]), /gerekçe/);
    await assert.rejects(depo.topluMaliyetGecerlilikDuzelt([{ urunId: 'u1', gecerlilik: '2999-11-23', maliyet: 25000, gerekce: 'Fatura no 1' }]), /ileri/);
    await depo.topluMaliyetGecerlilikDuzelt([
      { urunId: 'u1', gecerlilik: '2026-11-23', maliyet: 25000, gerekce: 'Sitede yazılı maliyet' },
      { urunId: 'u2', gecerlilik: '2026-11-24', maliyet: 54167, kdv: 20, gerekce: 'Alış faturası 24.11' },
    ], 'yonetici');
    const f = await depo.finansOku();
    assert.equal(F.maliyetBul(f, 'u1', Date.parse('2026-11-23T08:00:00Z')).maliyet, 25000);
    assert.equal(F.maliyetBul(f, 'u2', Date.parse('2026-11-25T08:00:00Z')).maliyet, 54167);
    assert.equal(F.maliyetBul(f, 'u2', Date.parse('2026-12-02T08:00:00Z')).maliyet, 60000, 'sonraki kayıt geçerliliğini korur');
    assert.equal(f.hbUrunler.u2?.maliyet, undefined, 'daha yeni kayıt varken kart maliyeti yazılmaz');
    assert.equal(f.maliyetGecmisi.u1.at(-1).kaydeden, 'yonetici');
  });

  // ───────────── PayTR ─────────────
  await test('PayTR tutar okuyucu: "10,8", "9.76", "1.234,56" ve bozuk değer', () => {
    assert.deepEqual([PT.paytrTutar('10,8'), PT.paytrTutar('9.76'), PT.paytrTutar('1.234,56'), PT.paytrTutar('1234'), PT.paytrTutar('abc'), PT.paytrTutar('')], [1080, 976, 123456, 123400, undefined, undefined]);
  });

  await test('Taksit matrisi: tek çekim oranı, taksit oranı, girilmemiş taksit eksik', () => {
    const ayar = { posOranBp: 249, posTaksitOranlari: { 3: 599 } };
    assert.deepEqual(F.posKomisyonOraniBul(ayar, 1), { oranBp: 249, kaynak: 'tek-cekim' });
    assert.deepEqual(F.posKomisyonOraniBul(ayar, 3), { oranBp: 599, kaynak: 'taksit-matrisi' });
    assert.deepEqual(F.posKomisyonOraniBul(ayar, 6), { kaynak: 'eksik' });
  });

  const siparis = (no, ek = {}) => ({
    no, token: 'tok', tarih: '2026-12-01T10:00:00.000Z', durum: 'teslim-edildi', musteri: { ad: 'Q', soyad: 'A', tel: '5550000000', eposta: 'q@a.test' },
    teslimat: { il: 'İstanbul', ilce: 'Kadıköy', adres: 'Adres' }, fatura: { tip: 'bireysel' },
    kalemler: [{ tip: 'urun', id: 'u1', ad: 'Ürün', adet: 1, birimFiyat: 100, toplam: 100, parcalar: [] }],
    urunlerToplami: 100, setIndirimi: 0, sepetIndirimi: 0, kargo: 0, toplam: 100, stokDusuldu: true,
    paytr: { ref: 'AL' + 'a'.repeat(32), test: true, beklemeBitis: 0, sonuc: 'odendi' }, gecmis: [], ...ek,
  });

  await test('Gerçek PayTR kesintisi kâr hesabına girer; vade farkı müşteriden alınırsa satıcının kaybı net tutar farkıdır', () => {
    const s = siparis('AL-K1');
    const f = F.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [], paytrIslemleri: { 'AL-K1': { taksit: 3, tahsilat: 11000, kesinti: 1300, sorgu: '' } } });
    assert.deepEqual(SM.webPosKesintisi(s, f), { tutar: 300, kaynak: 'paytr', taksit: 3 }, '100 TL sipariş, 110 TL çekildi, 13 TL kesinti → satıcıya 97 TL');
    const oranli = F.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [], onMuhasebe: { posOranBp: 249, posSabit: 25 } });
    assert.deepEqual(SM.webPosKesintisi(s, oranli), { tutar: 249 + 25, kaynak: 'tek-cekim', taksit: 0 });
    assert.equal(SM.webPosKesintisi({ ...s, paytr: undefined }, oranli).tutar, 0, 'havale');
  });

  // PayTR taklidi: durum sorgusu ve iade
  process.env.PAYTR_MOD = 'test'; process.env.PAYTR_MERCHANT_ID = '123456'; process.env.PAYTR_MERCHANT_KEY = 'anahtar'; process.env.PAYTR_MERCHANT_SALT = 'tuz';
  process.env.PAYTR_SITE_URL = 'https://ornek.test/';
  const gercekFetch = globalThis.fetch;
  const istekler = [];
  let iadeler = [];
  let iadeDavranisi = 'basari';
  globalThis.fetch = async (url, secenek) => {
    const adres = String(url);
    const govde = new URLSearchParams(secenek?.body ?? '');
    istekler.push({ adres, govde: Object.fromEntries(govde) });
    const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (adres.endsWith('/odeme/durum-sorgu')) {
      return json({ status: 'success', payment_amount: '100,00', payment_total: '100.00', kesinti_tutari: '2.49', net_tutar: '97.51', taksit: '0', currency: 'TL', odeme_tipi: 'KART', test_mode: '1', returns: iadeler });
    }
    if (adres.endsWith('/odeme/iade')) {
      if (iadeDavranisi === 'ag') throw new TypeError('fetch failed');
      if (iadeDavranisi === 'red') return json({ status: 'error', err_no: '006', err_msg: 'Toplam iade tutarı odeme tutarindan fazla olamaz' });
      iadeler = [...iadeler, { return_amount: govde.get('return_amount'), reference_no: govde.get('reference_no') }];
      return json({ status: 'success', merchant_oid: govde.get('merchant_oid'), return_amount: govde.get('return_amount'), reference_no: govde.get('reference_no') });
    }
    throw new Error('beklenmeyen istek ' + adres);
  };
  try {
    fs.writeFileSync(path.join(kok, 'siparisler.json'), JSON.stringify([siparis('AL-I1')]));

    await test('Karta iade: imza doğru, aynı form ikinci kez gelirse PayTR’ye ikinci istek gitmez', async () => {
      finansSifirla();
      const id = '44444444-4444-4444-8444-444444444444';
      const k = await KI.kartIadesiYap({ no: 'AL-I1', islemId: id, tutar: 4000, neden: 'Kısmi iade' });
      assert.equal(k.durum, 'tamam');
      const iade = istekler.filter((x) => x.adres.endsWith('/odeme/iade'));
      assert.equal(iade.length, 1);
      const beklenen = (await import('node:crypto')).createHmac('sha256', 'anahtar').update('123456' + 'AL' + 'a'.repeat(32) + '40.00' + 'tuz').digest('base64');
      assert.equal(iade[0].govde.paytr_token, beklenen);
      assert.equal(iade[0].govde.return_amount, '40.00');
      const tekrar = await KI.kartIadesiYap({ no: 'AL-I1', islemId: id, tutar: 4000, neden: 'Kısmi iade' });
      assert.equal(tekrar.durum, 'tamam');
      assert.equal(istekler.filter((x) => x.adres.endsWith('/odeme/iade')).length, 1, 'ikinci istek yok');
    });

    await test('Karta iade: kalan tutarı aşan iade PayTR’ye gitmeden reddedilir (PayTR panelinden yapılan iade de düşülür)', async () => {
      const once = istekler.filter((x) => x.adres.endsWith('/odeme/iade')).length;
      await assert.rejects(KI.kartIadesiYap({ no: 'AL-I1', islemId: '55555555-5555-4555-8555-555555555555', tutar: 6100, neden: 'Fazla' }), /iade edilebilir tutar/);
      assert.equal(istekler.filter((x) => x.adres.endsWith('/odeme/iade')).length, once);
    });

    await test('Karta iade: PayTR reddederse kayıt "reddedildi", ağ hatasında "belirsiz" olur ve yeni iade açılamaz', async () => {
      iadeDavranisi = 'red';
      const r = await KI.kartIadesiYap({ no: 'AL-I1', islemId: '66666666-6666-4666-8666-666666666666', tutar: 1000, neden: 'Deneme' });
      assert.equal(r.durum, 'reddedildi');
      assert.match(r.hata, /006/);
      iadeDavranisi = 'ag';
      const b = await KI.kartIadesiYap({ no: 'AL-I1', islemId: '77777777-7777-4777-8777-777777777777', tutar: 1000, neden: 'Deneme' });
      assert.equal(b.durum, 'belirsiz');
      await assert.rejects(KI.kartIadesiYap({ no: 'AL-I1', islemId: '88888888-8888-4888-8888-888888888888', tutar: 500, neden: 'Yeni' }), /sonucu belirsiz/);
      // PayTR listesinde görünmüyor, 15 dakika geçmedi: belirsiz kalır, iade isteği gitmez
      const sayi = istekler.filter((x) => x.adres.endsWith('/odeme/iade')).length;
      assert.equal((await KI.kartIadesiDogrula(b.id)).durum, 'belirsiz');
      // Aslında PayTR'de yapılmış çıkarsa: tamam
      iadeler = [...iadeler, { return_amount: '10.00', reference_no: b.referansNo }];
      assert.equal((await KI.kartIadesiDogrula(b.id)).durum, 'tamam');
      assert.equal(istekler.filter((x) => x.adres.endsWith('/odeme/iade')).length, sayi, 'doğrulama para göndermez');
      iadeDavranisi = 'basari';
    });

    await test('PayTR durum yanıtı siparişle uyuşmazsa reddedilir (tutar/test/kart)', () => {
      const s = siparis('AL-X');
      const d = { tutar: 10000, tahsilat: 10000, kesinti: 249, net: 9751, taksit: 0, test: true, tur: 'KART', paraBirimi: 'TL', iadeler: [] };
      assert.equal(KI.paytrDurumUyusmazligi(s, d), undefined);
      assert.match(KI.paytrDurumUyusmazligi(s, { ...d, tutar: 9000 }), /tutar/);
      assert.match(KI.paytrDurumUyusmazligi(s, { ...d, test: false }), /test/);
      assert.match(KI.paytrDurumUyusmazligi(s, { ...d, tur: 'EFT' }), /kart/);
    });
  } finally {
    globalThis.fetch = gercekFetch;
    for (const k of Object.keys(process.env)) if (k.startsWith('PAYTR')) delete process.env[k];
  }

  // ───────────── Kampanya / kupon ─────────────
  const girdiTy = { urunKdv: 20, desi: 3, kargoFirmasi: 'aras', komisyonKdvDahil: true, islemBedeli: 0, hizmetBedeli: 0, stopajBp: 100, maliyet: 50000, oranBp: 1500 };
  const kmp = (ek) => ({ ad: 'K', tur: 'kampanya', indirimTur: 'yuzde', deger: 1000, saticiPayiBp: 10_000, ...ek });
  await test('Kampanya + kupon sırayla uygulanır; platform payı satıcı gelirinden düşmez; aynı türden en yüksek tek indirim', () => {
    const s = K.kampanyaHesabi(100000, [kmp({ ad: 'Flaş %10' }), kmp({ ad: 'Flaş %5', deger: 500 }), kmp({ ad: 'Kupon 50 TL', tur: 'kupon', indirimTur: 'tutar', deger: 5000, saticiPayiBp: 0 })], girdiTy);
    assert.deepEqual(s.uygulanan.map((x) => [x.ad, x.indirim, x.satici, x.platform]), [['Flaş %10', 10000, 10000, 0], ['Kupon 50 TL', 5000, 0, 5000]]);
    assert.deepEqual([s.musteri, s.saticiGeliri, s.saticiIndirimi, s.platformIndirimi], [85000, 90000, 10000, 5000]);
    assert.equal(s.oranBp, 1500);
    assert.equal(s.efektifBp, 1500, 'Trendyol komisyonu KDV dahil: efektif = oran');
    assert.ok(s.netKar !== undefined && s.netKar < 90000 * 100 / 120);
  });

  await test('Özel komisyon yalnız fiyat sınırının altında geçerli; alt sepet limiti ve indirim tavanı', () => {
    const ozel = [kmp({ ad: 'Komisyon fırsatı', tur: 'komisyon', indirimTur: 'yok', deger: 0, komisyonBp: 900, fiyatUst: 95000 })];
    assert.equal(K.kampanyaHesabi(100000, ozel, girdiTy).oranBp, 1500, '1.000 TL > 950 TL sınır');
    assert.equal(K.kampanyaHesabi(90000, ozel, girdiTy).oranBp, 900);
    assert.equal(K.indirimTutari({ indirimTur: 'yuzde', deger: 2000, enCok: 5000 }, 100000), 5000);
    assert.equal(K.indirimTutari({ indirimTur: 'tutar', deger: 5000, altLimit: 150000 }, 100000), 0);
    assert.equal(K.indirimTutari({ indirimTur: 'fiyat', deger: 79900 }, 100000), 20100);
  });

  await test('Kampanya durumu tarihe göre; kapsam ürün ve kanalla sınırlı', () => {
    assert.equal(K.kampanyaDurumu({ bas: '2026-12-10', kapali: false }, '2026-12-03'), 'planli');
    assert.equal(K.kampanyaDurumu({ bas: '2026-11-01', son: '2026-11-30', kapali: false }, '2026-12-03'), 'bitti');
    assert.equal(K.kampanyaDurumu({ bas: '2026-11-01', kapali: true }, '2026-12-03'), 'kapali');
    assert.equal(K.kampanyaKapsar({ kanal: 'trendyol', urunler: ['a'] }, 'trendyol', 'b'), false);
    assert.equal(K.kampanyaKapsar({ kanal: 'trendyol', urunler: [] }, 'hepsiburada', 'a'), false);
  });

  await test('Kampanya kaydı doğrulanır ve finansa yazılır (yalnız komisyon türünde oran zorunlu)', async () => {
    finansSifirla();
    await assert.rejects(depo.kampanyaKaydet({ id: U1, kanal: 'trendyol', ad: 'Oran yok', tur: 'komisyon', indirimTur: 'yok', deger: 0, saticiPayiBp: 10000, urunler: [], bas: '2026-12-01', kapali: false }));
    await depo.kampanyaKaydet({ id: U1, kanal: 'trendyol', ad: 'Aralık', tur: 'kampanya', indirimTur: 'yuzde', deger: 1000, saticiPayiBp: 10000, urunler: ['u1'], bas: '2026-12-01', kapali: false });
    await depo.kampanyaKaydet({ id: U1, kanal: 'trendyol', ad: 'Aralık güncel', tur: 'kampanya', indirimTur: 'yuzde', deger: 1500, saticiPayiBp: 5000, urunler: ['u1'], bas: '2026-12-01', kapali: false });
    const f = await depo.finansOku();
    assert.equal(f.kampanyalar.length, 1);
    assert.deepEqual([f.kampanyalar[0].ad, f.kampanyalar[0].deger, f.kampanyalar[0].saticiPayiBp], ['Aralık güncel', 1500, 5000]);
    await depo.kampanyaSil(U1);
    assert.equal((await depo.finansOku()).kampanyalar.length, 0);
  });

  const envanter = () => {
    const a = PY.bosAyarlar();
    a.kanallar.trendyol.urunler.u1 = { satista: true, kod: 'TY-U1', komisyonBp: 1500, kanalFiyat: 1000, gorunenFiyat: 899, fiyatTakip: false };
    return a;
  };
  await test('Trendyol vitrin fiyatı panel fiyatından düşükse uyarılır; tanımlı kampanya fiyatı açıklıyorsa uyarı kalkar', () => {
    const f = F.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [], hbAyar: { kargoFirmasi: 'aras' }, hbUrunler: { u1: { kategori: 'elle', kdv: 20, desi: 3, maliyet: 50000 } } });
    const u = urun('u1');
    const o = K.kampanyaOzeti(u, 'trendyol', f, envanter(), '2026-12-03');
    assert.equal(o.gorunen.fiyat, 89900);
    assert.ok(o.gorunen.saticiKarsilarsa < o.gorunen.platformKarsilarsa);
    f.kampanyalar = [F.KampanyaSema.parse({ id: U1, kanal: 'trendyol', ad: 'Flaş', tur: 'kampanya', indirimTur: 'fiyat', deger: 89900, saticiPayiBp: 10000, urunler: ['u1'], bas: '2026-12-01', olusturma: '' })];
    const o2 = K.kampanyaOzeti(u, 'trendyol', f, envanter(), '2026-12-03');
    assert.equal(o2.gorunen, undefined);
    assert.equal(o2.sonuc.musteri, 89900);
  });

  await test('Web sepette indirimi kampanya hesabına girer', () => {
    const f = F.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [], hbAyar: { kargoFirmasi: 'aras' }, hbUrunler: { u1: { kategori: 'elle', kdv: 20, desi: 3, maliyet: 50000 } } });
    const o = K.kampanyaOzeti(urun('u1', { sepetteIndirim: 10 }), 'web', f, PY.bosAyarlar(), '2026-12-03');
    assert.equal(o.sonuc.musteri, 90000);
    assert.equal(o.sonuc.saticiIndirimi, 10000);
  });

  await test('Toplu Excel: bilgi sütunları eklenir, geri yüklenince yok sayılır (değişiklik çıkmaz)', () => {
    const f = F.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [], hbAyar: { kargoFirmasi: 'aras' }, hbUrunler: { u1: { kategori: 'elle', kdv: 20, desi: 3, maliyet: 50000 } } });
    const m = { urunler: [urun('u1')] };
    const a = envanter();
    const tablo = TG.topluSablon(m, a, f);
    assert.equal(tablo[0].length, TG.TOPLU_BASLIK.length + TG.TOPLU_BILGI_BASLIK.length);
    const i = tablo[0].indexOf('Bilgi · Trendyol kampanyalı müşteri fiyatı (TL)');
    assert.equal(tablo[1][i], 1000);
    const o = TG.topluOnizle(tablo.map((r) => r.map(String)), m, a);
    assert.deepEqual([o.degisiklikler.length, o.hatalar.length], [0, 0]);
  });

  // ───────────── Sanal set ─────────────
  const setMagaza = {
    urunler: [urun('a', { fiyat: 300, stok: 5, gtin: ean('869000000000') }), urun('b', { fiyat: 100, stok: 7 })],
    setler: [{ id: 'set1', ad: 'A+B seti', kalemler: [{ urunId: 'a', adet: 1 }, { urunId: 'b', adet: 2 }] }],
  };
  // Stok başlangıcı sabit (03.12.2026): yoksa "şimdi" sayılıyor ve sipariş saatiyle aynı milisaniyeye denk gelmeyince
  // sipariş stok dışı kalıyordu (test ara sıra kalıyordu)
  const setAyar = () => { const a = PY.bosAyarlar(); a.kanallar.trendyol.stokBaslangic = '2026-01-01T00:00:00.000Z'; a.kanallar.trendyol.setIlanlari.set1 = { kod: 'TY-SET1', satista: true }; return a; };
  const gelen = (ek = {}) => ({
    kanal: 'trendyol', anahtar: 'P1', siparisNo: 'S1', paketNo: 'P1', tarih: new Date().toISOString(), hamDurum: 'Created',
    kalemler: [{ satirId: '501', barkod: 'TY-SET1', ad: 'Set ilanı', adet: 2, tutar: 100000, saticiIndirimi: 2001, kanalIndirimi: 999, komisyonBp: 1200, ...ek }],
  });

  await test('Set ilanı satırı parçalara ayrılır: tutar/indirim kuruşu kuruşuna bölünür, adet set × parça', () => {
    const { kalemler } = SK.setKalemleriniAc(gelen().kalemler, undefined, 'trendyol', setMagaza, setAyar());
    assert.deepEqual(kalemler.map((k) => [k.setParca.urunId, k.adet, k.satirId]), [['a', 2, '501#a'], ['b', 4, '501#b']]);
    assert.equal(kalemler.reduce((t, k) => t + k.tutar, 0), 100000);
    assert.equal(kalemler.reduce((t, k) => t + (k.saticiIndirimi ?? 0), 0), 2001);
    assert.equal(kalemler.reduce((t, k) => t + (k.kanalIndirimi ?? 0), 0), 999);
    assert.deepEqual(kalemler[0].tutar, 60000, 'ağırlık site fiyatı: 300 vs 2×100');
  });

  await test('Set satışı aktarımda parça stoklarını düşer; set tanımı sonradan değişse de kayıtlı oran kullanılır', () => {
    const b1 = PY.birlestir([gelen()], new Map(), setMagaza, setAyar(), 'api');
    const kayit = b1.kayitlar[0];
    assert.deepEqual(kayit.kalemler.map((k) => [k.urunId, k.adet, k.dusulen, k.set?.satirId]), [['a', 2, 2, '501'], ['b', 4, 4, '501']]);
    assert.deepEqual([...b1.ozet.stok], [['a', -2], ['b', -4]]);
    const degisik = { ...setMagaza, setler: [{ ...setMagaza.setler[0], kalemler: [{ urunId: 'a', adet: 3 }] }] };
    const b2 = PY.birlestir([gelen({ hamDurum: 'Picking' })], new Map([[kayit.id, kayit]]), degisik, setAyar(), 'api');
    const k2 = (b2.kayitlar[0] ?? kayit).kalemler;
    assert.deepEqual(k2.map((k) => [k.urunId, k.adet]), [['a', 2], ['b', 4]], 'satış anındaki parça oranı');
    assert.equal([...b2.ozet.stok].length, 0, 'ikinci kez stok düşülmez');
  });

  await test('Set iptal olunca parçaların stoğu geri eklenir; kanala dönülecek satır asıl set satırıdır', () => {
    const b1 = PY.birlestir([gelen()], new Map(), setMagaza, setAyar(), 'api');
    const kayit = b1.kayitlar[0];
    assert.deepEqual(SK.kanalSatirlari(kayit.kalemler), [{ satirId: '501', adet: 2, ad: 'A+B seti' }]);
    assert.deepEqual(SK.trendyolSatirlari(kayit.kalemler), [{ lineId: 501, quantity: 2 }]);
    const b2 = PY.birlestir([{ ...gelen({ hamDurum: 'Cancelled' }), hamDurum: 'Cancelled' }], new Map([[kayit.id, kayit]]), setMagaza, setAyar(), 'api');
    assert.deepEqual([...b2.ozet.stok], [['a', 2], ['b', 4]]);
  });

  await test('Bağlantıdan önce eşleşmeden gelen set satırı, bağlanınca parçalara dönüşür (çift satır kalmaz)', () => {
    const b0 = PY.birlestir([gelen()], new Map(), setMagaza, PY.bosAyarlar(), 'api');
    const eski = b0.kayitlar[0];
    assert.equal(eski.kalemler[0].urunId, undefined);
    const b1 = PY.birlestir([gelen({ hamDurum: 'Picking' })], new Map([[eski.id, eski]]), setMagaza, setAyar(), 'api');
    assert.deepEqual(b1.kayitlar[0].kalemler.map((k) => k.urunId), ['a', 'b']);
  });

  await test('Set stok hedefi: parçaların yettiği set sayısı; durdurulan ya da silinen sete 0 yazılır', () => {
    const stok = new Map([['a', 5], ['b', 7]]);
    stok.set(SK.setAnahtari('set1'), SK.setSatilabilir(setMagaza.setler[0].kalemler, stok));
    const a = setAyar();
    assert.deepEqual(SEN.stokHedefleri('trendyol', a.kanallar.trendyol, stok).hedefler, [{ urunId: 'set:set1', kod: 'TY-SET1', stok: 3 }]);
    a.kanallar.trendyol.setIlanlari.set1.satista = false;
    assert.equal(SEN.stokHedefleri('trendyol', a.kanallar.trendyol, stok).hedefler[0].stok, 0);
    a.kanallar.trendyol.setIlanlari.set1.satista = true;
    const silinmis = SEN.stokHedefleri('trendyol', a.kanallar.trendyol, new Map([['a', 5]]));
    assert.equal(silinmis.hedefler[0].stok, 0);
    assert.match(silinmis.uyarilar[0], /katalogda yok/);
  });

  await test('Set ilanı bağlama kuralları: parça barkodu, başka ürünün kodu reddedilir; satış durmadan bağlantı kaldırılmaz', () => {
    const a = PY.bosAyarlar();
    a.kanallar.trendyol.urunler.b = { satista: true, kod: 'TY-B', fiyatTakip: false };
    assert.throws(() => SI.setIlanBagla(a, 'trendyol', 'set1', ean('869000000000'), setMagaza), /kendi barkodu/);
    assert.throws(() => SI.setIlanBagla(a, 'trendyol', 'set1', 'TY-B', setMagaza), /bağlı/);
    SI.setIlanBagla(a, 'trendyol', 'set1', 'TY-SET1', setMagaza);
    assert.equal(PY.urunEsle({ barkod: 'TY-SET1' }, setMagaza, a, 'trendyol'), undefined, 'set kodu tekil ürüne eşlenmez');
    assert.throws(() => SI.setIlanKaldir(a, 'trendyol', 'set1'), /satışı durdurun/);
    SI.setIlanSatis(a, 'trendyol', 'set1', false);
    SI.setIlanKaldir(a, 'trendyol', 'set1');
    assert.equal(a.kanallar.trendyol.setIlanlari.set1, undefined);
  });

  // ───────────── İndirim ölçümü ─────────────
  await test('Trendyol paketindeki indirim adları siparişe yazılır', () => {
    const g = PY.trendyolPaketi({
      shipmentPackageId: 9, orderNumber: 'N1', orderDate: Date.now(), shipmentPackageStatus: 'Created',
      lines: [{ quantity: 1, barcode: 'X', productName: 'Ü', lineUnitPrice: 90, lineSellerDiscount: 5, lineTyDiscount: 5, lineId: 1 }],
      discountDisplays: [{ displayName: 'Sepette %10 İndirim', discountAmount: 10 }, { displayName: '', discountAmount: 3 }],
    });
    assert.deepEqual(g.indirimler, [{ ad: 'Sepette %10 İndirim', tutar: 1000 }]);
    const b = PY.birlestir([g], new Map(), { urunler: [] }, PY.bosAyarlar(), 'api');
    assert.deepEqual(b.kayitlar[0].indirimler, [{ ad: 'Sepette %10 İndirim', tutar: 1000 }]);
  });

  await test('İndirim ölçümü: indirimli/indirimsiz adet başı kâr, kim karşıladı, indirimin kâra etkisi', () => {
    const r = (ek) => ({ tur: 'satis', kanal: 'trendyol', siparisNo: 'S', gun: '2026-12-01', urunId: 'u1', adet: 1, saticiIndirimi: 0, kanalIndirimi: 0, saticiGeliri: 120000, kdvHaricGelir: 100000, komisyon: 18000, netKar: 30000, ...ek });
    const defter = [r({ siparisNo: 'A', saticiIndirimi: 12000, saticiGeliri: 108000, kdvHaricGelir: 90000, komisyon: 16200, netKar: 21000 }), r({ siparisNo: 'B', kanalIndirimi: 5000 }), r({ siparisNo: 'C' }), r({ siparisNo: 'D', saticiIndirimi: 6000, netKar: undefined })];
    const [x] = K.indirimOlcumu(defter, new Map([['trendyol:A', ['Kupon']]]));
    assert.deepEqual([x.adet, x.indirimliAdet, x.saticiIndirimi, x.kanalIndirimi, x.indirimsizKarAdet, x.indirimliKarAdet], [4, 3, 18000, 5000, 1, 2]);
    assert.deepEqual(x.adlar, ['Kupon']);
    // 12.000 indirim: KDV hariç 10.000 − komisyon payı (16.200/1,2 × 12.000/108.000 = 1.500) = 8.500
    assert.equal(K.indirimKarEtkisi(defter[0]), 8500);
    const sonuc = K.kampanyaSonucu({ kanal: 'trendyol', urunler: ['u1'], bas: '2026-12-01', son: '2026-12-02' }, defter);
    assert.deepEqual([sonuc.adet, sonuc.karliAdet, sonuc.netKar], [3, 2, 51000]);
  });

  await test('Ortak para paylaştırma modülü satış defterinden aynı sonucu verir', () => {
    assert.deepEqual(DF.paylastir(100, [1, 1, 1]), [34, 33, 33]);
  });
} finally {
  await vite.close();
}
console.log(`\nSonuç: ${gecen} geçti, ${kalan} başarısız.`);
process.exitCode = kalan ? 1 : 0;
