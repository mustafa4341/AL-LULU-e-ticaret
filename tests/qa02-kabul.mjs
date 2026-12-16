/**
 * AL LULU HOME — QA-02 (02.12.2026) kabul ve regresyon testleri (R01–R30'un veritabanı gerektirmeyen bölümü).
 * Uygulamanın gerçek fonksiyonlarını çağırır; kanal API'leri yalnız fetch düzeyinde taklit edilir. Dış ağa çıkmaz, canlı veriye dokunmaz.
 * Veritabanı (PostgreSQL) gerektirenler: tests/qa02-veritabani.mjs
 * Çalıştırma: node tests/qa02-kabul.mjs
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
process.env.VERI_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'qa02-kabul-'));
process.env.TZ = 'Europe/Istanbul';
const kok = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(pathToFileURL(path.join(kok, 'package.json')).href);
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const vite = await createServer({ root: kok, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });

let gecen = 0; let kalan = 0;
const sonuclar = [];
async function test(ad, fn) {
  const bas = Date.now();
  try { await fn(); gecen++; sonuclar.push({ ad, sonuc: 'PASS', ms: Date.now() - bas }); console.log(`  PASS  ${ad}`); }
  catch (e) { kalan++; sonuclar.push({ ad, sonuc: 'FAIL', ms: Date.now() - bas, hata: e.message }); console.error(`  FAIL  ${ad}\n        → ${e.stack}`); }
}
const gercekFetch = globalThis.fetch;
/** fetch'i geçici olarak taklit eder; beklenmeyen adres testi düşürür */
async function fetchIle(yanitla, is) {
  const cagrilar = [];
  globalThis.fetch = async (u, o = {}) => { const url = new URL(typeof u === 'string' ? u : u.url ?? String(u)); cagrilar.push({ url, yontem: o.method ?? 'GET', govde: o.body }); return yanitla(url, o, cagrilar.length); };
  try { return await is(cagrilar); } finally { globalThis.fetch = gercekFetch; }
}
const json = (v, status = 200, headers = {}) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', ...headers } });
async function ortamla(env, is) {
  const eski = {};
  for (const [k, v] of Object.entries(env)) { eski[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try { return await is(); } finally { for (const [k, v] of Object.entries(eski)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}
const HB = { HEPSIBURADA_MERCHANT_ID: '11111111-2222-3333-4444-555555555555', HEPSIBURADA_KULLANICI: 'qa', HEPSIBURADA_PAROLA: 'qa', HEPSIBURADA_USER_AGENT: 'qa_dev', HEPSIBURADA_ORTAM: 'canli' };
const TY = { TRENDYOL_SATICI_ID: '999999', TRENDYOL_API_KEY: 'qa', TRENDYOL_API_SECRET: 'qa', TRENDYOL_ORTAM: 'canli' };
const SIT = '1865ba81-3f82-4db9-b77e-f68924e97641';

try {
  const api = await vite.ssrLoadModule('/src/lib/pazaryeriApi.ts');
  const P = await vite.ssrLoadModule('/src/lib/pazaryeri.ts');
  await test('Depo formu değişmeyen veya eski kanal limitini yeniden yazmaz', () => {
    const a = P.bosAyarlar();
    a.kanallar.trendyol.urunler.u1 = { kod: 'A', stokTavani: 6 };
    a.kanallar.hepsiburada.urunler.u1 = { kod: 'B', stokTavani: 7 };
    const gir = (kanal, deger, onceki) => ({ kanal, urunId: 'u1', deger, onceki });
    const sonuc = P.stokTavaniUygula(a, [gir('trendyol', '3', '3'), gir('hepsiburada', '4', '5')]);
    assert.equal(sonuc.degisen, 0);
    assert.deepEqual(sonuc.atlanan, [{ kanal: 'hepsiburada', urunId: 'u1' }]);
    assert.equal(a.kanallar.trendyol.urunler.u1.stokTavani, 6);
    assert.equal(a.kanallar.hepsiburada.urunler.u1.stokTavani, 7);
    assert.equal(P.stokTavaniUygula(a, [gir('trendyol', '', '6')]).degisen, 1);
    assert.equal(a.kanallar.trendyol.urunler.u1.stokTavani, undefined);
    assert.equal(P.stokTavaniUygula(a, [gir('trendyol', '', '6')]).degisen, 0);
  });
  const senkron = await vite.ssrLoadModule('/src/lib/pazaryeriSenkron.ts');
  const ek = await vite.ssrLoadModule('/src/lib/ekIlan.ts');
  const hbApi = await vite.ssrLoadModule('/src/lib/hepsiburadaApi.ts');
  const hbIlan = await vite.ssrLoadModule('/src/lib/hepsiburadaIlanIslem.ts');
  const { iadeSoruIslemi } = await vite.ssrLoadModule('/src/lib/iadeSoru.ts');
  const talep = await vite.ssrLoadModule('/src/lib/hepsiburadaTalep.ts');
  const katalogHb = await vite.ssrLoadModule('/src/lib/hepsiburadaKatalog.ts');
  const tyApi = await vite.ssrLoadModule('/src/lib/trendyolApi.ts');
  const hazirlik = await vite.ssrLoadModule('/src/lib/hazirlik.ts');
  const dis = await vite.ssrLoadModule('/src/lib/kanalDisDegisim.ts');
  const bildirim = await vite.ssrLoadModule('/src/lib/kanalBildirim.ts');
  const D = await vite.ssrLoadModule('/src/lib/satisDefteri.ts');
  const F = await vite.ssrLoadModule('/src/lib/finans.ts');
  const depo = await vite.ssrLoadModule('/src/lib/depo.ts');
  const akis = await vite.ssrLoadModule('/src/lib/siparisAkisi.ts');
  const surum = await vite.ssrLoadModule('/src/lib/surum.ts');
  const sema = await vite.ssrLoadModule('/src/lib/sema.ts');
  const iade = await vite.ssrLoadModule('/src/lib/pazaryeriDepo.ts');

  const magaza = { urunler: [{ id: 'u1', marka: 'QA', kisaAd: 'Tencere', kategoriler: [], stok: 4, barkod: '8690000000012' }], setler: [] };
  const finans = (x = {}) => F.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [], hbAyar: { kargoFirmasi: 'aras' }, hbUrunler: { u1: { kategori: 'elle', kdv: 20, desi: 2, maliyet: 100000, oranBp: 1000 } }, maliyetGecmisi: { u1: [{ an: '2025-01-01T00:00:00Z', maliyet: 100000 }] }, ...x });
  const kalem = (x = {}) => ({ anahtar: 'k1', urunId: 'u1', ad: 'Tencere', adet: 1, tutar: 240000, komisyonBp: 1000, komisyonKaynagi: 'kanal', stok: 'dusuldu', dusulen: 1, eksik: 0, durum: 'teslim-edildi', ...x });
  const siparis = (x = {}) => ({ id: 'trendyol-1', kanal: 'trendyol', siparisNo: 'S1', paketNo: '1', tarih: '2026-11-20T10:00:00.000Z', durum: 'teslim-edildi', hamDurum: '', toplam: 240000, kalemler: [kalem()], kaynak: 'api', stokDisi: false, gecmis: [], ...x });
  const ayar = () => P.EnvanterAyarSema.parse({});

  await test('R01 Aynı fiziksel ürünün ikinci ilanı da aynı stok hedefini alır; başka ürüne bağlı kod reddedilir', () => {
    const a = ayar();
    a.kanallar.trendyol.urunler.u1 = { ...a.kanallar.trendyol.urunler.u1, kod: '8690000000012', satista: true };
    a.kanallar.trendyol.urunler.u2 = { kod: '8690000000099', satista: true };
    ek.ekIlanEkle(a, 'trendyol', 'u1', '8690000000029');
    const { hedefler, uyarilar } = senkron.stokHedefleri('trendyol', a.kanallar.trendyol, new Map([['u1', 4], ['u2', 1]]));
    assert.deepEqual(hedefler.filter((h) => h.urunId === 'u1').map((h) => [h.kod, h.stok]), [['8690000000012', 4], ['8690000000029', 4]]);
    assert.equal(uyarilar.length, 0);
    assert.throws(() => ek.ekIlanEkle(a, 'trendyol', 'u1', '8690000000099'), /başka bir site ürününe/);
    assert.throws(() => ek.ekIlanEkle(a, 'trendyol', 'u1', '8690000000029'), /zaten/);
    // İkinci ilandan gelen satış aynı fiziksel stoğa düşer
    assert.equal(a.eslesmeler[P.kodNormal('8690000000029')], 'u1');
  });

  await test('R02 İki HB kolisinin iki etiketi eksiksiz üretilir; bozuk koli gizlenmez', () => ortamla(HB, async () => {
    const pdf = Buffer.from('%PDF-1.4 koli').toString('base64');
    const r = await fetchIle(() => json({ data: [pdf, pdf] }), () => hbApi.hbSiparisEtiketleri(['P1', 'P2']));
    assert.equal(r.length, 4);
    assert.deepEqual(r.map((x) => [x.paketNo, x.sira, !!x.veri]), [['P1', 1, true], ['P1', 2, true], ['P2', 1, true], ['P2', 2, true]]);
    const eksik = await fetchIle(() => json({ data: [pdf, ''] }), () => hbApi.hbSiparisEtiketleri(['P1']));
    assert.equal(eksik.length, 2);
    assert.match(eksik[1].hata, /2\. sıradaki etiket/);
    // HB dizi sırasını garanti etmiyor (14.12.2026): panel sırayı koli numarası diye göstermez
    assert.ok(r.every((x) => !('koli' in x)));
    for (const d of ['src/pages/yonetim/siparisler/kargo-etiketi.ts', 'src/pages/yonetim/siparisler/pazaryeri/[id].astro']) {
      const s = fs.readFileSync(path.join(kok, d), 'utf8');
      assert.doesNotMatch(s, /koli[- ]\$\{/, d);
      assert.match(s, /HB_KOLI_NOTU[,\]]/, d);
    }
  }));

  await test('HB harici fatura yalnız seçilen etkin pakete gider, eski paket numarasıyla gönderilmez', () => ortamla(HB, async () => {
    const items = [
      { id: 'a', quantity: 1, packageNumber: 'P1', status: 'Delivered' },
      { id: 'b', quantity: 2, packageNumber: 'P2', status: 'Packaged', hasInvoice: true },
      { id: 'c', quantity: 1, packageNumber: 'P3', status: 'Cancelled' },
      { id: 'd', quantity: 1, status: 'Open' },
    ];
    const link = 'https://example.org/fatura-p2.pdf';
    await fetchIle((_u, o) => o.method === 'GET' ? json({ items }) : new Response(null, { status: 204 }), async (cagrilar) => {
      const paketler = await hbApi.hbFaturaPaketleri('123');
      assert.deepEqual([...paketler.keys()], ['P1', 'P2']);
      assert.deepEqual(paketler.get('P2').map((k) => k.id), ['b']);
      for (const no of ['', 'P3', 'eski']) await assert.rejects(hbApi.hbHariciFaturaLinki('123', no, link), /paket bu siparişte bulunamadı/);
      await hbApi.hbHariciFaturaLinki('123', 'P2', link);
      const yazilar = cagrilar.filter((c) => c.yontem !== 'GET');
      assert.equal(yazilar.length, 1);
      assert.equal(yazilar[0].yontem, 'PUT');
      assert.equal(yazilar[0].url.href, `https://oms-external.hepsiburada.com/packages/merchantid/${HB.HEPSIBURADA_MERCHANT_ID}/packagenumber/P2/invoice`);
      assert.deepEqual(JSON.parse(yazilar[0].govde), { invoiceLink: link });
    });
    await assert.rejects(fetchIle((_u, o) => o.method === 'GET' ? json({ items }) : json({ message: 'Invoice already exists' }, 409),
      () => hbApi.hbHariciFaturaLinki('123', 'P2', link)), /Yeni bağlantı doğrulanamadı/);
  }));

  await test('R03 101 açık müşteri sorusu eksiksiz çekilir; yarım sayfa başarı sayılmaz', () => ortamla(HB, async () => {
    const hepsi = Array.from({ length: 101 }, (_, i) => ({ issueNumber: i + 1, createdAt: '2026-12-01T10:00:00', lastContent: 'Soru ' + (i + 1), conversations: [] }));
    const sayfalar = [];
    const r = await fetchIle((u) => {
      const p = Number(u.searchParams.get('page'));
      sayfalar.push(u.search);
      return json({ data: hepsi.slice((p - 1) * 25, p * 25), totalPageCount: 5 });
    }, () => talep.hbSorular(1));
    assert.deepEqual(sayfalar, [1, 2, 3, 4, 5].map((p) => `?status=1&page=${p}&size=25`));
    assert.equal(r.length, 101);
    assert.equal(new Set(r.map((x) => x.no)).size, 101);
    await assert.rejects(fetchIle(() => json({ data: hepsi.slice(0, 25), totalPageCount: 9 }), () => talep.hbSorular(1)), /aynı sayfayı tekrarladı/);
    await assert.rejects(fetchIle(() => json({ data: [], totalPageCount: 2 }), () => talep.hbSorular()), /eksik geldi/);
  }));

  await test('HB Satıcıya Sor liste, geçmiş, sayaç ve yanıt mağaza kimliğiyle gider. OMS başlıkları değişmez', () => ortamla(HB, async () => {
    const istekler = [];
    const soru = { issueNumber: 45, conversations: [{ from: 'Customer', content: 'Soru metni' }] };
    const cevap = 'A'.repeat(2000);
    let cevaplandi = false;
    await fetchIle((u, o) => {
      istekler.push({ u, ...o, headers: new Headers(o.headers) });
      if (u.pathname.endsWith('/count')) return json({ waitingForAnswer: 1 });
      if (u.pathname.endsWith('/answer')) { cevaplandi = true; return new Response(null, { status: 204 }); }
      if (u.hostname.startsWith('oms-')) return json({ items: [] });
      return json({ data: cevaplandi ? [] : [soru] });
    }, async () => {
      assert.equal(await hbIlan.hbSoruSayisi(), 1);
      assert.equal((await talep.hbSorular('gecmis', 1))[0].metin, 'Soru metni');
      await assert.rejects(talep.hbSoruCevapla(45, cevap + 'x', 'Soru metni'), /2000/);
      const form = new FormData();
      for (const [ad, deger] of Object.entries({ eylem: 'soru-cevapla', kanal: 'hepsiburada', soru: '45', gorulen: 'Soru metni', cevap })) form.set(ad, deger);
      // Testte sayaç deposu bağlı değil. Kanal yanıtı kabul ettiyse form başarı adresini döndürmeli.
      const donus = new URL(await iadeSoruIslemi(form), 'http://localhost');
      assert.match(donus.searchParams.get('ok'), /^Cevap Hepsiburada’ya gönderildi\./);
      await hbApi.hbSiparisKalemleri('123');
    });
    const oms = istekler.pop();
    const basic = (ad) => 'Basic ' + Buffer.from(ad + ':' + HB.HEPSIBURADA_PAROLA).toString('base64');
    assert.equal(oms.headers.has('merchantId'), false);
    assert.equal(oms.headers.get('Authorization'), basic(HB.HEPSIBURADA_KULLANICI));
    for (const { u, headers } of istekler) {
      assert.equal(u.origin, 'https://api-asktoseller-merchant.hepsiburada.com');
      assert.equal(headers.get('merchantId'), HB.HEPSIBURADA_MERCHANT_ID);
      assert.equal(headers.get('Authorization'), basic(HB.HEPSIBURADA_MERCHANT_ID));
      assert.equal(headers.get('User-Agent'), HB.HEPSIBURADA_USER_AGENT);
      assert.equal(u.searchParams.has('merchantId'), false);
    }
    assert.deepEqual(istekler.map((x) => x.method), ['GET', 'GET', 'GET', 'POST', 'GET']);
    assert.equal(istekler[0].u.pathname + istekler[0].u.search, '/api/v1.0/issues/count');
    assert.deepEqual(istekler[1].u.searchParams.getAll('status'), ['1', '2', '3', '4']);
    const post = istekler[3];
    assert.equal(post.u.pathname, '/api/v1.0/issues/45/answer');
    assert.equal(post.headers.has('Content-Type'), false, 'multipart sınırını fetch oluşturur');
    assert.ok(post.body instanceof FormData);
    assert.deepEqual([...post.body], [['Answer', cevap]]);
  }));

  await test('HB 404/4040 boş liste ve sıfır sayaçtır. Diğer hatalar ve reddedilen cevap gizlenmez', () => ortamla(HB, async () => {
    assert.deepEqual(await fetchIle(() => json({ code: '4040' }, 404), () => talep.hbSorular()), []);
    assert.equal(await fetchIle(() => json({ errorCode: 4040 }, 404), () => hbIlan.hbSoruSayisi()), 0);
    for (const status of [401, 403, 404]) {
      for (const oku of [() => talep.hbSorular(), () => hbIlan.hbSoruSayisi()]) {
        await assert.rejects(fetchIle(() => json({ code: 4041 }, status), oku), (e) => e.status === status);
      }
    }
    await assert.rejects(fetchIle(() => json({}), () => hbIlan.hbSoruSayisi()), /beklenen biçimde/);
    await assert.rejects(fetchIle((_u, o) => o.method === 'POST' ? json({ code: 4040 }, 404) : json({ data: [{ issueNumber: 45, lastContent: 'Soru' }] }),
      () => talep.hbSoruCevapla(45, 'Örnek cevap', 'Soru')), (e) => e.status === 404);
  }));

  await test('R04 Eksik Trendyol komisyon/ilan sayfası başarı kabul edilmez', () => ortamla(TY, async () => {
    const satir = { id: 'c1', title: 'QA', variants: [{ barcode: '8690000000012', salePrice: 1000, commission: 12 }] };
    const yanit = (u) => json({ totalPages: 3, totalElements: 250, content: u.searchParams.get('page') === '0' ? [satir] : [] });
    const ozet = await fetchIle(yanit, () => tyApi.tyOnayliIceriklerOzetli());
    assert.equal(ozet.cekim.tam, false);
    await assert.rejects(fetchIle(yanit, () => tyApi.tyOnayliIcerikler()), /eksik geldi/);
  }));

  await test('R05 HB eşleştirme HTTP 200 + success:false başarı sayılmaz; işlenmeyen karar "işleniyor" kalır', () => ortamla(HB, async () => {
    await assert.rejects(fetchIle(() => json({ success: false, message: 'Ürün bulunamadı' }), () => katalogHb.hbEslesmeKarari(['SKU1'], HB.HEPSIBURADA_MERCHANT_ID, true)), /Ürün bulunamadı|uygulanmadı|reddedil/);
    const r = await fetchIle(() => json({ success: true, data: [] }), () => katalogHb.hbEslesmeKarari(['SKU1'], HB.HEPSIBURADA_MERCHANT_ID, true));
    assert.equal(r.durum, 'isleniyor');
  }));

  await test('R06 Test ortamındaki aynı sipariş numarası canlıdakiyle çakışmaz, stok düşürmez', () => {
    const a = ayar();
    a.kanallar.hepsiburada.stokBaslangic = '2026-11-01T00:00:00.000Z';
    a.kanallar.hepsiburada.urunler.u1 = { kod: 'SKU1', satista: true };
    const gelen = { kanal: 'hepsiburada', siparisNo: '4212', paketNo: '77', tarih: '2026-12-01T10:00:00.000Z', durum: 'yeni', hamDurum: 'Open', toplam: 240000, kalemler: [{ anahtar: 'k1', stokKodu: 'SKU1', ad: 'Tencere', adet: 1, tutar: 240000, durum: 'yeni' }] };
    const canli = P.birlestir([gelen], new Map(), magaza, a, 'api', '2026-12-01T11:00:00.000Z', new Map(), new Map(), false, { ortam: 'canli', hesap: 'aaaaaaaaaaaa' });
    const kayitlar = new Map(canli.kayitlar.map((x) => [x.id, x]));
    const test_ = P.birlestir([gelen], kayitlar, magaza, a, 'api', '2026-12-01T12:00:00.000Z', new Map(), new Map(), false, { ortam: 'test', hesap: 'bbbbbbbbbbbb' });
    const t = test_.kayitlar[0];
    assert.ok(t, 'test kaydı ayrı kayıt olarak oluşmalı');
    assert.notEqual(t.id, canli.kayitlar[0].id);
    assert.equal(t.stokDisi, true);
    assert.equal(test_.ozet.stok.size, 0, 'test kaydı stok düşürmez');
    assert.equal(P.testKaydiMi(t), true);
  });

  await test('R07 SIT/test kayıtları ciroya, kâra ve hazırlık listesine katılmaz', () => {
    const t = siparis({ id: 'hepsiburada-TEST.9', kanal: 'hepsiburada', ortam: 'test', stokDisi: true });
    const gercek = siparis();
    const defter = D.satisDefteri({ webSiparisleri: [], pazaryeriSiparisleri: [t, gercek], magaza, finans: finans() });
    assert.equal(defter.length, 1);
    assert.equal(defter[0].kanal, 'trendyol');
    assert.equal(hazirlik.pazaryeriHazirlik({ ...t, durum: 'yeni', kalemler: [kalem({ durum: 'yeni' })] }, magaza), undefined);
    // Kaynağı bilinmeyen (eski, stok dışı) kayıt "gerçek" olarak işaretlenmez
    assert.equal(P.kayitOrtami({ stokDisi: true }), 'bilinmiyor');
  });

  await test('R07b/E07 Canlı yayında ve canlı veritabanında SIT bağlantısı açılmaz; boş ortam hiçbir zaman test/canlı sayılmaz', async () => {
    const d = () => api.pazaryeriApiDurumu('hepsiburada');
    await ortamla({ ...HB, HEPSIBURADA_ORTAM: 'test', VERCEL_ENV: 'production' }, () => assert.equal(d(), 'eksik'));
    await ortamla({ ...HB, HEPSIBURADA_ORTAM: 'test', SUPABASE_URL: 'https://yrbvywobqnrqqvkndvqj.supabase.co' }, () => assert.equal(d(), 'eksik'));
    await ortamla({ ...HB, HEPSIBURADA_ORTAM: undefined }, () => assert.equal(d(), 'eksik'));
    await ortamla({ ...HB, HEPSIBURADA_ORTAM: 'CANLI ' }, () => assert.equal(d(), 'eksik'));
    await ortamla({ ...HB, HEPSIBURADA_MERCHANT_ID: SIT, VERCEL_ENV: 'production' }, () => assert.equal(d(), 'eksik'));
    await ortamla({ ...HB, VERCEL_ENV: 'preview' }, () => assert.equal(d(), 'eksik'));
    await ortamla({ ...HB, VERCEL_ENV: 'production' }, () => assert.equal(d(), 'canli'));
  });

  await test('BUG-QA02-007 HB indirimleri canlı sipariş yolunda ayrışır: hbDiscount kanal, merchantDiscount satıcı; tek kez uygulanır', () => ortamla(HB, async () => {
    const kalem = { lineItemId: 'L1', status: 'Delivered', merchantSku: 'SKU1', productName: 'Tencere', quantity: 2, unitPrice: { amount: 900 }, totalPrice: { amount: 1800 },
      hbDiscount: { totalPrice: { amount: 150 }, unitPrice: { amount: 75 } }, merchantDiscount: { totalPrice: { amount: 50 }, unitPrice: { amount: 25 } }, commissionRate: 9, vatRate: 20 };
    const siparisler = await fetchIle((u) => /ordernumber/.test(u.pathname) ? json({ orderDate: '2026-12-01T10:00:00', items: [kalem] })
      : u.pathname.endsWith('/delivered') ? json({ items: [{ orderNumber: '900', deliveredDate: '2026-12-01T12:00:00' }], totalCount: 1, pageCount: 1, offset: 0, limit: 100 }) : json({ items: [], totalCount: 0, pageCount: 0, offset: 0, limit: 100 }),
      () => api.kanalSiparisAl('hepsiburada', Date.parse('2026-11-30T00:00:00Z'), Date.now(), AbortSignal.timeout(10000)));
    assert.equal(siparisler.length, 1);
    const k = siparisler[0].kalemler[0];
    assert.deepEqual([k.tutar, k.kanalIndirimi, k.saticiIndirimi, k.komisyonBp, k.kdvOrani], [180000, 15000, 5000, 900, 20]);
    const a = ayar(); a.kanallar.hepsiburada.stokBaslangic = '2026-11-01T00:00:00.000Z'; a.kanallar.hepsiburada.urunler.u1 = { kod: 'SKU1', satista: true };
    const b = P.birlestir(siparisler, new Map(), magaza, a, 'api', '2026-12-01T13:00:00.000Z', new Map(), new Map(), false, { ortam: 'canli' });
    const defter = D.satisDefteri({ webSiparisleri: [], pazaryeriSiparisleri: b.kayitlar, magaza, finans: finans() });
    assert.equal(defter[0].musteriOdedigi, 180000);
    assert.equal(defter[0].saticiGeliri, 195000, 'satıcı geliri = müşterinin ödediği + HB indirimi; satıcı indirimi ikinci kez düşülmez');
    // Aynı sipariş yeniden çekilince indirim ikiye katlanmaz
    const m = new Map(b.kayitlar.map((x) => [x.id, x]));
    const b2 = P.birlestir(siparisler, m, magaza, a, 'api', '2026-12-01T14:00:00.000Z', new Map(), new Map(), false, { ortam: 'canli' });
    assert.equal((b2.kayitlar[0] ?? b.kayitlar[0]).kalemler[0].kanalIndirimi, 15000);
  }));

  await test('R13 Yanlış/fazla/eksik barkod sunucuda reddedilir (istemci sayacına güvenilmez)', () => {
    const k = [{ kodlar: ['8690000000012'], adet: 2, ad: 'Tencere' }];
    const oku = (l) => hazirlik.okutmalariCoz(JSON.stringify(l));
    const b = (kod) => ({ tur: 'barkod', kod });
    assert.equal(hazirlik.paketDenetle(k, oku([b('8690000000012'), b('9999999999999')])).gecerli, false);
    assert.equal(hazirlik.paketDenetle(k, oku([b('8690000000012'), b('8690000000012'), b('8690000000012')])).gecerli, false);
    assert.equal(hazirlik.paketDenetle(k, oku([b('8690000000012')])).gecerli, false);
    assert.equal(hazirlik.paketDenetle(k, oku([b('8690000000012'), b('8690000000012')])).gecerli, true);
    assert.equal(hazirlik.okutmalariCoz('[{"tur":"barkod"}]'), undefined);
    assert.equal(hazirlik.okutmalariCoz('2'), undefined);
  });

  await test('R14 Elle paketleme gerekçe ister ve barkod okutulmuş gibi kaydedilmez', () => {
    const k = [{ kodlar: ['8690000000012'], adet: 1, ad: 'Tencere' }];
    assert.equal(hazirlik.okutmalariCoz(JSON.stringify([{ tur: 'elle', kalem: 0 }])), undefined, 'gerekçesiz elle sayım kabul edilmez');
    const r = hazirlik.paketDenetle(k, hazirlik.okutmalariCoz(JSON.stringify([{ tur: 'elle', kalem: 0, gerekce: 'Barkod yırtık' }])));
    assert.equal(r.gecerli, true);
    assert.equal(r.barkodlu, 0);
    assert.equal(r.elle, 1);
    assert.match(r.not, /barkod okutulmadı/);
    assert.match(r.not, /Barkod yırtık/);
  });

  await test('R19 Kısmi iade: stok, ciro ve maliyet orantılı; iki ayrı iade tarihi ayrı satır; tekrar sayılmaz', () => {
    const k = kalem({ adet: 3, tutar: 720000, dusulen: 3, iadeAdet: 2, iadeler: [
      { id: 'iade-0001', tarih: '2026-12-01T10:00:00.000Z', adet: 1, karar: 'satilabilir', paraDurumu: 'yapildi' },
      { id: 'iade-0002', tarih: '2026-12-02T10:00:00.000Z', adet: 1, karar: 'hasarli', paraDurumu: 'bekliyor' },
    ] });
    const defter = D.satisDefteri({ webSiparisleri: [], pazaryeriSiparisleri: [siparis({ toplam: 720000, kalemler: [k] })], magaza, finans: finans() });
    const satis = defter.filter((r) => r.tur === 'satis');
    const iadeler = defter.filter((r) => r.tur !== 'satis');
    assert.equal(satis.length, 1);
    assert.equal(satis[0].adet, 3, 'eski satış satırı değişmez');
    assert.deepEqual(iadeler.filter((r) => r.adet).map((r) => [r.gun, r.adet]).sort(), [['2026-12-01', -1], ['2026-12-02', -1]]);
    // Hasarlı dönen ürün stoğa girmez; alış maliyeti ayrı (adet 0) zarar satırıdır, satış ters kaydına karışmaz
    // 04.12.2026: kısmi iadenin dönüş kargosu ayrı (adet 0, tahmini) zarar satırıdır; hasarlı ürün zararı ondan ayrı kalır
    const kayip = iadeler.filter((r) => r.adet === 0 && !r.anahtar.endsWith(':donus-kargo'));
    const donus = iadeler.filter((r) => r.anahtar.endsWith(':donus-kargo'));
    assert.ok(donus.length <= 1 && donus.every((r) => r.kargoTahmini && r.netKar < 0), 'dönüş kargosu tek, tahmini ve zarar');
    assert.equal(kayip.length, 1);
    assert.equal(kayip[0].netKar, -100000);
    assert.equal(kayip[0].gun, '2026-12-02');
    const top = D.defterToplami(defter);
    assert.equal(top.adet, 1, 'net satış 1 adet');
    assert.throws(() => iade.kismiIadePlani({ ad: 'Tencere', adet: 3, iadeAdet: 2, dusulen: 1, durum: 'teslim-edildi' }, 2), /En fazla 1/);
    // E20: önceki ayın satışı Aralık'ta iade edilince Kasım satışı yerinde kalır, Aralık'ta eksi satır görünür
    const aralik = D.satisDefteri({ webSiparisleri: [], pazaryeriSiparisleri: [siparis({ toplam: 720000, kalemler: [k] })], magaza, finans: finans(), bas: '2026-12-01', son: '2026-12-31' });
    assert.equal(aralik.filter((r) => r.adet < 0).length, 2);
  });

  await test('R20 Harici kanal rezervasyonu: "onaylı" politikada fiziksel stok onaysız değişmez; "kapalı"da hiç değişmez', () => {
    const plan = [{ urunId: 'u1', kod: 'X', tur: 'al', kanalda: 2, hedef: 4 }];
    const a = (p, karar) => ({ disStokPolitikasi: p, urunler: { u1: { kod: 'X', disStok: { stok: 2, tarih: '2026-12-01T10:00:00.000Z', ...(karar ? { karar } : {}) } } } });
    assert.equal(dis.disStokPolitikasiUygula(a('onayli'), plan)[0].tur, 'bekle');
    assert.equal(dis.disStokPolitikasiUygula(a('onayli', 'al'), plan)[0].tur, 'al');
    assert.equal(dis.disStokPolitikasiUygula(a('onayli', 'yoksay'), plan)[0].tur, 'yoksay');
    assert.equal(dis.disStokPolitikasiUygula(a('kapali'), plan)[0].tur, 'temizle');
    assert.equal(dis.disStokPolitikasiUygula(a(undefined), plan)[0].tur, 'al', 'varsayılan davranış (29.11 kullanıcı isteği) korunur');
  });

  await test('R27 Retry-After: saniye ve HTTP-date doğru işlenir, anlaşılmayan değer yok sayılır', () => {
    const simdi = Date.parse('2026-12-02T10:00:00Z');
    assert.equal(api.retryAfterMs('5', simdi), 5000);
    assert.equal(api.retryAfterMs('Wed, 02 Dec 2026 10:00:30 GMT', simdi), 30000);
    assert.equal(api.retryAfterMs('Wed, 02 Dec 2026 09:00:00 GMT', simdi), 0);
    assert.equal(api.retryAfterMs('yarın', simdi), undefined);
    assert.equal(api.retryAfterMs(null, simdi), undefined);
  });

  await test('R28 Kısa Retry-After beklenip denenir; uzun süre istekte beklenmez, işlem süresiyle birlikte sonraki tura bırakılır; yazma tekrarlanmaz', () => ortamla(TY, async () => {
    const kisa = await fetchIle((u, o, n) => n === 1 ? json({ message: 'yavaş' }, 429, { 'retry-after': '1' }) : json({ totalPages: 1, content: [] }), async (c) => { await tyApi.tyOnayliIceriklerOzetli(); return c.length; });
    assert.equal(kisa, 2);
    const bas = Date.now();
    await fetchIle(() => json({ message: 'yavaş' }, 429, { 'retry-after': '600' }), async (c) => {
      await assert.rejects(tyApi.tyOnayliIceriklerOzetli(), (e) => { assert.equal(e.bekleMs, 600000); return true; });
      assert.equal(c.length, 1, 'uzun süre istenince aynı istekte tekrar denenmez');
    });
    assert.ok(Date.now() - bas < 3000);
    await fetchIle(() => json({ message: 'hata' }, 503), async (c) => {
      await assert.rejects(api.trendyolCagir((id) => `/x/${id}`, 'Yazma', AbortSignal.timeout(5000), { json: { a: 1 } }));
      assert.equal(c.length, 1, 'yazma isteği kör tekrarlanmaz');
    });
  }));

  await test('E03 HTTP 200 HTML/bozuk/boş gövde başarı sayılmaz', () => ortamla(TY, async () => {
    for (const govde of ['<!doctype html><html>bakım</html>', '{"content":[', '']) {
      await assert.rejects(fetchIle(() => new Response(govde, { status: 200 }), () => tyApi.tyOnayliIceriklerOzetli()), (e) => e.name !== 'AssertionError');
    }
  }));

  await test('R29 Aynı webhook kilit doluyken kaybolmaz: tek olay bekler, yalnız sonraki başarılı çekimle kapanır', () => {
    const b = ayar().kanallar.trendyol.bildirim;
    const olay = bildirim.bildirimOlayi(JSON.stringify({ shipmentPackageId: 9, status: 'Created' }));
    bildirim.bildirimEkle(b, olay, '2026-12-02T10:00:00.000Z');
    bildirim.bildirimEkle(b, olay, '2026-12-02T10:00:05.000Z');
    assert.equal(b.olaylar.length, 1);
    assert.equal(b.olaylar[0].sayi, 2);
    // Kilit doluyken biten çekim bildirimden ÖNCE başlamıştı: olay kapanmaz
    bildirim.bildirimIslendi(b, Date.parse('2026-12-02T10:00:01.000Z'));
    assert.equal(bildirim.bekleyenBildirimler(b).length, 1);
    bildirim.bildirimBasarisiz(b, 'HTTP 503', Date.parse('2026-12-02T10:01:00.000Z'));
    assert.equal(bildirim.bekleyenBildirimler(b)[0].is, 'tekrar');
    bildirim.bildirimIslendi(b, Date.parse('2026-12-02T10:02:00.000Z'));
    assert.equal(bildirim.bekleyenBildirimler(b).length, 0);
  });

  await test('E24 HB Delivered → Packaged geriye dönüşü ve items:null kabul edilmez', () => {
    const a = ayar();
    a.kanallar.hepsiburada.stokBaslangic = '2026-11-01T00:00:00.000Z';
    a.kanallar.hepsiburada.urunler.u1 = { kod: 'SKU1', satista: true };
    const g = (durum, ham) => ({ kanal: 'hepsiburada', siparisNo: '55', paketNo: '5', tarih: '2026-12-01T10:00:00.000Z', durum, hamDurum: ham, toplam: 240000, kalemler: [{ anahtar: 'k1', stokKodu: 'SKU1', ad: 'Tencere', adet: 1, tutar: 240000, durum }] });
    const ilk = P.birlestir([g('teslim-edildi', 'Delivered')], new Map(), magaza, a, 'api');
    const m = new Map(ilk.kayitlar.map((x) => [x.id, x]));
    const sonra = P.birlestir([g('hazirlaniyor', 'Packaged')], m, magaza, a, 'api');
    const son = sonra.kayitlar[0] ?? [...m.values()][0];
    assert.equal(son.durum, 'teslim-edildi');
  });

  await test('R30 Yayındaki commit/ortam servis kontrolünde doğru görünür; bilinmeyen değer uydurulmaz', async () => {
    await ortamla({ VERCEL_GIT_COMMIT_SHA: 'abcdef1234567890abcdef1234567890abcdef12', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_ENV: 'production', VERCEL_REGION: 'hnd1' }, () => {
      const s = surum.surumBilgisi();
      assert.deepEqual([s.commit, s.dal, s.ortam, s.bolge], ['abcdef1', 'main', 'production', 'hnd1']);
    });
    const bos = surum.surumBilgisi();
    assert.equal(bos.commit, undefined);
    assert.equal(bos.ortam, 'yerel');
    const servis = await vite.ssrLoadModule('/src/lib/servisKontrol.ts');
    await ortamla({ VERCEL_GIT_COMMIT_SHA: 'abcdef1234567890abcdef1234567890abcdef12', VERCEL_GIT_COMMIT_REF: 'main' }, async () => {
      const rapor = await servis.servisKontrolCalistir({ canliTest: false });
      const kart = rapor.servisler.find((x) => x.id === 'surum');
      assert.equal(kart.parametreler.find((p) => p.ad === 'Commit').deger, 'abcdef1');
      assert.ok(kart.parametreler.some((p) => p.ad === 'Veritabanı şeması'));
    });
  });

  /* -------- Havale (yerel dosya modu; PostgreSQL karşılığı qa02-veritabani.mjs) -------- */
  const webSiparis = (no, x = {}) => sema.SiparisSema.parse({
    no, token: 'a'.repeat(32), tarih: new Date().toISOString(), durum: 'odeme-bekliyor',
    musteri: { ad: 'Test', soyad: 'Müşteri', tel: '05000000000' }, teslimat: { il: 'Ankara', ilce: 'Çankaya', adres: 'Test Mah. No 1' }, fatura: { tip: 'bireysel' },
    kalemler: [{ tip: 'urun', id: 'u1', ad: 'Tencere', sku: 'S', icerik: '', parcalar: [{ urunId: 'u1', adet: 1 }], adet: 1, birimFiyat: 2400, indirim: 0, toplam: 2400 }],
    urunlerToplami: 2400, setIndirimi: 0, sepetIndirimi: 0, kampanyaIndirimi: 0, kargo: 0, toplam: 2400, stokDusuldu: false, gecmis: [{ tarih: new Date().toISOString(), durum: 'odeme-bekliyor' }], ...x,
  });

  await test('R08/R09 Havale rezervasyonu stok ayırır; süresi dolunca kendiliğinden serbest kalır', () => {
    const simdi = Date.now();
    const acik = webSiparis('AL261202-0001', { rezervasyonBitis: simdi + 3600_000 });
    const dolan = webSiparis('AL261202-0002', { rezervasyonBitis: simdi - 1000 });
    const eski = webSiparis('AL261202-0003');
    assert.equal(depo.webAyrilanAdetleri([acik], simdi).get('u1'), 1);
    assert.equal(depo.webAyrilanAdetleri([dolan, eski], simdi).size, 0);
    assert.equal(akis.havaleRezervasyonu(acik, simdi), 'acik');
    assert.equal(akis.havaleRezervasyonu(dolan, simdi), 'doldu');
    assert.equal(akis.havaleRezervasyonu(eski, simdi), 'yok');
  });

  await test('R10 Süresi bitmiş havaleye sonradan ödeme: ödeme kaybolmaz, stok yoksa müdahale durumu oluşur ve çözülünce kalkar', () => {
    const s = webSiparis('AL261202-0004', { durum: 'odendi', gecmis: [{ tarih: new Date().toISOString(), durum: 'odendi', islem: akis.HAVALE_STOKSUZ }] });
    assert.equal(akis.stokAyrilamadi(s), true);
    assert.equal(akis.siradakiDurum(s), undefined, 'stok tamamlanmadan hazırlığa geçmez');
    assert.equal(akis.stokAyrilamadi({ ...s, stokDusuldu: true }), false);
    assert.equal(akis.stokAyrilamadi({ ...s, durum: 'iptal' }), false);
  });

  await test('R15 Veritabanı okuma hatası boş sipariş listesine dönüşmez (Vercel)', () => ortamla({ VERCEL: '1', SUPABASE_URL: 'https://kapali.example.invalid', SUPABASE_KEY: 'x', SUPABASE_SUNUCU_ANAHTARI: 'y' }, async () => {
    const taze = await createServer({ root: kok, logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
    try {
      const d = await taze.ssrLoadModule('/src/lib/depo.ts');
      const eskiHata = console.error; console.error = () => {};
      try {
        await assert.rejects(fetchIle(() => json({ code: 'XX000', message: 'kapalı' }, 500), () => d.siparisleriOku()), /erişilemiyor/);
        // R21: boş dönen veritabanı eski yerel dosyayla yeniden kurulmaz
        const cagri = await fetchIle(() => json(null), async (c) => { await d.magazaOku(true).catch(() => undefined); return c.map((x) => x.url.pathname); });
        assert.ok(!cagri.some((x) => /magaza_kaydet/.test(x)), 'boş okuma mağazayı yeniden kurmamalı: ' + cagri);
        // R17: koşullu yazma fonksiyonu yoksa finans koşulsuz yazılmaz
        const fd = await taze.ssrLoadModule('/src/lib/finansDepo.ts');
        const yazmalar = []; let rpc = 0;
        await fetchIle((u, o) => {
          if (/medya_dosyalari/.test(u.pathname) && (o.method ?? 'GET') !== 'GET') yazmalar.push(u.pathname);
          if (/rpc\/medya_kosullu_yaz/.test(u.pathname)) rpc++;
          if (/rpc\/medya_kosullu_yaz/.test(u.pathname)) return json({ code: 'PGRST202', message: 'yok' }, 404);
          return json([]);
        }, () => assert.rejects(fd.giderEkle({ tarih: '2026-12-01', kategori: 'reklam', not: 'QA', tutar: 1000 }, undefined, '00000000-0000-4000-8000-000000000002')));
        assert.ok(rpc > 0, 'koşullu yazma denenmeli');
        assert.deepEqual(yazmalar, [], 'koşulsuz finans yazımı yapılmamalı');
      } finally { console.error = eskiHata; }
    } finally { await taze.close(); }
  }));

  await test('DIS_SERVISLER_KAPALI: geri yüklenen kopyada pazaryeri, ödeme ve e-posta kapalı', async () => {
    const altyapi = await vite.ssrLoadModule('/src/lib/altyapi.ts');
    const paytr = await vite.ssrLoadModule('/src/lib/paytr.ts');
    const env = { ...HB, ...TY, SMTP_HOST: 'smtp.x', SMTP_PAROLA: 'x', PAYTR_MOD: 'canli', PAYTR_MERCHANT_ID: '1', PAYTR_MERCHANT_KEY: 'k', PAYTR_MERCHANT_SALT: 's', PAYTR_SITE_URL: 'https://ornek.com' };
    await ortamla(env, () => { assert.equal(altyapi.epostaBagli(), true); assert.ok(paytr.paytrAyari()); });
    await ortamla({ ...env, VERCEL_ENV: 'preview' }, () => assert.equal(paytr.paytrAyari(), null, 'önizleme gerçek tahsilat başlatamaz'));
    await ortamla({ ...env, VERCEL_ENV: 'production' }, () => assert.ok(paytr.paytrAyari()));
    await ortamla({ ...env, DIS_SERVISLER_KAPALI: '1' }, () => {
      assert.equal(altyapi.epostaBagli(), false);
      assert.equal(paytr.paytrAyari(), null);
      assert.equal(api.pazaryeriApiDurumu('hepsiburada'), 'eksik');
      assert.equal(api.pazaryeriApiDurumu('trendyol'), 'eksik');
    });
  });

  await test('Yedek saklama: son N tam yedek kalır; yeni, eksik ve son geçerli yedek otomatik silinmez', async () => {
    const arac = await import(pathToFileURL(path.join(kok, 'scripts', 'tam-yedek.mjs')).href);
    const k = fs.mkdtempSync(path.join(os.tmpdir(), 'qa02-saklama-'));
    const kur = (ad, tam) => { fs.mkdirSync(path.join(k, ad)); fs.writeFileSync(path.join(k, ad, 'manifest.json'), JSON.stringify({ tam })); };
    kur('allulu-tam-20260101T000000', true); kur('allulu-tam-20260102T000000', true); kur('allulu-tam-20260103T000000', false); kur('allulu-tam-20260104T000000', true); kur('kisisel-klasor', true);
    assert.deepEqual(arac.eskileriSil(k, 2, path.join(k, 'allulu-tam-20260104T000000')), ['allulu-tam-20260101T000000']);
    assert.deepEqual(fs.readdirSync(k).sort(), ['allulu-tam-20260102T000000', 'allulu-tam-20260103T000000', 'allulu-tam-20260104T000000', 'kisisel-klasor']);
    assert.throws(() => arac.eskileriSil(k, 1, ''), /en az 2/);
    fs.rmSync(k, { recursive: true });
  });

  await test('R16a Finans şeması: yeni alanlar eski okuyucuda korunur, daha yeni kayıt yazılamaz', async () => {
    const f = F.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [], gelecekAlani: [1, 2] });
    assert.deepEqual(f.gelecekAlani, [1, 2], 'bilinmeyen üst alan silinmez');
    const fd = await vite.ssrLoadModule('/src/lib/finansDepo.ts');
    const yol = path.join(process.env.VERI_KLASORU, 'finans', 'kayitlar.json');
    fs.mkdirSync(path.dirname(yol), { recursive: true });
    const bosla = JSON.stringify({ belgeler: [], giderler: [], trendyol: [], olaylar: [], semaSurumu: 999, gelecekAlani: [1] });
    fs.writeFileSync(yol, bosla);
    await assert.rejects(fd.giderEkle({ tarih: '2026-12-01', kategori: 'reklam', not: 'QA', tutar: 1000 }, undefined, '00000000-0000-4000-8000-000000000001'), /daha yeni bir sürümle/);
    assert.equal(fs.readFileSync(yol, 'utf8'), bosla, 'dosya değişmemeli');
    fs.rmSync(yol);
  });
} finally {
  await vite.close();
}
console.log(`\nSonuç: ${gecen} geçti, ${kalan} başarısız.`);
if (process.env.QA_KANIT) fs.writeFileSync(process.env.QA_KANIT, JSON.stringify({ tarih: new Date().toISOString(), gecen, kalan, sonuclar }, null, 2));
process.exitCode = kalan ? 1 : 0;
