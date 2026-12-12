/**
 * QA-07 · Trendyol ilanını siteye çekme ve bağlama (13.12.2026). Gerçek PostgreSQL + Trendyol taklidi; dış ağa çıkmaz.
 *  1) Varsayılan çekme taslaktır, ilana bağlanır, stok ilandan gelir, Hepsiburada kapalı başlar, görseller alınır.
 *  2) "Hemen yayınla" seçilirse ve bilgiler tamsa ürün yayına girer; fotoğrafsız ilan taslak kalır.
 *  3) Aynı ilan ikinci kez veya aynı aktarımda iki kez ürün oluşturmaz.
 *  4) Başka bir ürünün bekleyen stok onayı bağlamayı engellemez; aynı ürününki engeller.
 *  5) Trendyol stok isteğini reddederse sebebi panele ulaşır.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

for (const k of Object.keys(process.env)) {
  if (/^(SUPABASE|TRENDYOL|HEPSIBURADA|PAYTR|SMTP|CRON|ZAMANLAYICI|PAZARYERI|YONETIM|OTURUM|VERCEL|DIS_SERVIS|ILK_KURULUM)/.test(k)) delete process.env[k];
}
process.env.TZ = 'Europe/Istanbul';
const kok = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const gecici = fs.mkdtempSync(path.join(os.tmpdir(), 'qa07-cekme-'));

const portAcik = (port) => new Promise((r) => { const s = net.connect({ host: '127.0.0.1', port }, () => { s.end(); r(true); }); s.on('error', () => r(false)); });
const bosPort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
let pgSurec;
if (!(await portAcik(Number(process.env.QA_PG_PORT ?? 55439)))) {
  const bin = process.env.QA_PG_BIN ?? 'C:/Program Files/PostgreSQL/18/bin';
  const exe = (ad) => path.join(bin, process.platform === 'win32' ? ad + '.exe' : ad);
  if (fs.existsSync(exe('initdb')) && fs.existsSync(exe('postgres'))) {
    const klasor = path.join(gecici, 'pg-data');
    const init = spawnSync(exe('initdb'), ['-D', klasor, '-U', 'qa', '-A', 'trust', '-E', 'UTF8', '--locale=C'], { encoding: 'utf8' });
    if (init.status === 0) {
      const port = await bosPort();
      process.env.QA_PG_PORT = String(port);
      process.env.QA_PG_KULLANICI = 'qa';
      pgSurec = spawn(exe('postgres'), ['-D', klasor, '-p', String(port), '-c', 'listen_addresses=127.0.0.1'], { stdio: 'ignore', windowsHide: true });
      for (let i = 0; i < 60 && !(await portAcik(port)); i++) await new Promise((r) => setTimeout(r, 250));
    }
  }
}

const { psql, baslat, TEST_ANAHTARI } = await import('../yardimci/postgrest-taklit.mjs');
const yedekArac = await import('../../scripts/tam-yedek.mjs');
try { await psql('postgres', 'select 1;'); } catch (e) { console.log('ATLANDI: yerel PostgreSQL yok (' + e.message.slice(0, 80) + ')'); process.exit(0); }

const DB = 'qa07_cekme_test';
let gecen = 0; let kalan = 0;
async function test(ad, fn) {
  try { const not = await fn(); gecen++; console.log(`  PASS  ${ad}${not ? ' · ' + not : ''}`); }
  catch (e) { kalan++; console.error(`  FAIL  ${ad}\n        → ${e.stack ?? e.message}`); }
}
async function kur(db) {
  await psql('postgres', `drop database if exists ${db} with (force);`);
  await psql('postgres', `create database ${db};`);
  await psql(db, `do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if; end $$;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    create schema storage; grant usage on schema storage to anon, authenticated, service_role;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, created_at timestamptz default now(), metadata jsonb);
    alter table storage.objects enable row level security;`);
  for (const g of yedekArac.migrationlar(kok)) {
    if (g.surum === '20261121160000') continue;
    await psql(db, 'begin;\n' + fs.readFileSync(path.join(kok, 'supabase', 'migrations', g.ad), 'utf8') + '\ncommit;');
  }
}
await kur(DB);
const sunucu = await baslat(DB, 0);
process.env.SUPABASE_URL = sunucu.url;
process.env.SUPABASE_KEY = 'anon';
process.env.SUPABASE_SUNUCU_ANAHTARI = TEST_ANAHTARI;
const yerelVeri = path.join(gecici, 'ana-veri');
fs.mkdirSync(yerelVeri, { recursive: true });
fs.copyFileSync(path.join(kok, 'veri', 'magaza.json'), path.join(yerelVeri, 'magaza.json'));
process.env.VERI_KLASORU = yerelVeri;

const require = createRequire(pathToFileURL(path.join(kok, 'package.json')).href);
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const vite = await createServer({ root: kok, logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });

process.env.TRENDYOL_SATICI_ID = '999001';
process.env.TRENDYOL_API_KEY = 'test-anahtar';
process.env.TRENDYOL_API_SECRET = 'test-gizli';
process.env.TRENDYOL_ORTAM = 'stage';
process.env.PAZARYERI_TEST_VERITABANI = '1';

const sharp = require('sharp');
// Beyaz zeminde ürün: kenar kırpma (beyazKenarKirp) tek renkli görseli boş sayar
const urunSekli = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#8a6a3a' } }).png().toBuffer();
const gorsel = await sharp({ create: { width: 600, height: 600, channels: 3, background: '#ffffff' } }).composite([{ input: urunSekli }]).jpeg().toBuffer();
const ilan = (barkod, ad, ek = {}) => ({
  productMainId: 'ANA-' + barkod, title: ad, description: '<p>Dayanıklı <b>test</b> ürünü.</p>', brand: { id: 7, name: 'Tefal' }, category: { id: 11, name: 'Tava' },
  images: [{ url: 'https://cdn.dsmcdn.com/' + barkod + '.jpg' }], attributes: [{ attributeId: 1, attributeName: 'Çap', attributeValue: '24 cm' }],
  variants: [{ barcode: barkod, stockCode: 'SKU-' + barkod, quantity: 7, price: { salePrice: 1499, listPrice: 1799 }, vatRate: 20, dimensionalWeight: 4, onSale: true }], ...ek,
});
const ilanlar = [
  ilan('8690000000011', 'Tefal Deneme Tava 24 cm'), ilan('8690000000028', 'Tefal Yayın Tava 28 cm'),
  ilan('8690000000035', 'Tefal Fotoğrafsız Tava 30 cm', { images: [] }), ilan('8690000000042', 'Tefal Çift Seçim Tava 20 cm'), ilan('8690000000059', 'Tefal Elle Bağlanan Tava'),
];
let stokYaniti;
const gercekFetch = globalThis.fetch;
const disIstek = [];
globalThis.fetch = async (girdi, secenek) => {
  const url = new URL(typeof girdi === 'string' ? girdi : girdi.url ?? String(girdi));
  if (url.hostname === '127.0.0.1') return gercekFetch(girdi, secenek);
  disIstek.push(`${secenek?.method ?? 'GET'} ${url.hostname}${url.pathname}`);
  const json = (v, durum = 200) => new Response(JSON.stringify(v), { status: durum, headers: { 'content-type': 'application/json' } });
  if (/dsmcdn\.com$/.test(url.hostname)) return new Response(new Blob([gorsel]), { headers: { 'content-type': 'image/jpeg' } });
  if (/batch-requests/.test(url.pathname)) return json(stokYaniti);
  if (/products\/approved/.test(url.pathname)) {
    const b = url.searchParams.get('barcode') ?? url.searchParams.get('barcodes');
    const liste = b ? ilanlar.filter((x) => x.variants[0].barcode === b) : ilanlar;
    return json({ totalPages: 1, totalElements: liste.length, page: 0, size: 100, content: liste });
  }
  return json({ totalPages: 0, content: [] });
};

try {
  const api = await vite.ssrLoadModule('/src/lib/pazaryeriApi.ts');
  const ice = await vite.ssrLoadModule('/src/lib/trendyolIceAktar.ts');
  const depo = await vite.ssrLoadModule('/src/lib/depo.ts');
  const pd = await vite.ssrLoadModule('/src/lib/pazaryeriDepo.ts');
  const py = await vite.ssrLoadModule('/src/lib/pazaryeri.ts');
  // Boş veritabanı ilk kurulumda örnek mağazayla dolar (canlıda bu değişken tanımlı değildir)
  process.env.ILK_KURULUM = '1';
  await depo.magazaGuncelle(() => undefined, 'test kurulumu');
  delete process.env.ILK_KURULUM;
  const bul = async (kod) => {
    const [m, a] = [await depo.magazaOku(true), await pd.envanterAyarlariOku()];
    const id = Object.entries(a.kanallar.trendyol.urunler).find(([, e]) => e.kod === kod)?.[0];
    return { urun: m.urunler.find((u) => u.id === id), a, id, toplam: m.urunler.length };
  };

  await test('CEK-01 Varsayılan çekme taslak oluşturur, ilana bağlar, stok ve fiyat ilandan gelir, Hepsiburada kapalı başlar', async () => {
    assert.equal(api.pazaryeriApiDurumu('trendyol') !== 'kapali', true, 'taklit bağlantı açık olmalı');
    const r = await ice.trendyoldanUrunCek([{ barkod: '8690000000011', kategori: 'tava' }]);
    assert.deepEqual(r.atlanan, []);
    const { urun, a, id } = await bul('8690000000011');
    assert.equal(urun.durum, 'taslak');
    assert.equal(urun.stok, 7);
    assert.equal(urun.fiyat, 1499);
    assert.deepEqual(urun.kategoriler, ['tava']);
    assert.equal(urun.gorseller.length, 1);
    assert.equal(a.kanallar.hepsiburada.urunler[id].satista, false);
    assert.equal(a.kanallar.trendyol.urunler[id].fiyatTakip, false, 'çekilen ilanın fiyatı kendiliğinden değiştirilmez');
  });

  await test('CEK-02 "Hemen yayınla" yalnız bilgileri tam ilanı yayına alır; fotoğrafsız ilan taslak kalır', async () => {
    await ice.trendyoldanUrunCek([{ barkod: '8690000000028', kategori: 'tava', hemenYayinla: true }, { barkod: '8690000000035', kategori: 'tava', hemenYayinla: true }]);
    assert.equal((await bul('8690000000028')).urun.durum, 'yayinda');
    assert.equal((await bul('8690000000035')).urun.durum, 'taslak');
  });

  await test('CEK-03 Aynı ilan ikinci kez ya da aynı seçimde iki kez ürün oluşturmaz', async () => {
    const once = (await bul('8690000000011')).toplam;
    const r = await ice.trendyoldanUrunCek([{ barkod: '8690000000011', kategori: 'tava' }, { barkod: '8690000000042', kategori: 'tava' }, { barkod: '8690000000042', kategori: 'tava' }]);
    assert.equal(r.eklenen.length, 1);
    assert.equal(r.atlanan.length, 2, r.atlanan.join(' | '));
    assert.equal((await bul('8690000000011')).toplam, once + 1);
  });

  await test('BAGLA-01 Başka ürünün bekleyen stok onayı bağlamayı engellemez; aynı ürününki engeller', async () => {
    const [bekleyenUrun, digerUrun] = (await depo.magazaOku(true)).urunler.slice(0, 2).map((u) => u.id);
    await pd.envanterAyarlariGuncelle((a) => {
      a.kanallar.trendyol.urunler[bekleyenUrun] = { satista: true, kod: 'BEKLEYEN-1', fiyatTakip: false };
      a.kanallar.trendyol.bekleyenStok = { id: 'q1', tarih: new Date().toISOString(), kalemler: [{ urunId: bekleyenUrun, kod: 'BEKLEYEN-1', stok: 1, onceki: 0 }] };
    });
    await assert.rejects(ice.trendyolIlaniniBagla('8690000000059', bekleyenUrun), /onaylanınca/);
    await ice.trendyolIlaniniBagla('8690000000059', digerUrun);
    const a = await pd.envanterAyarlariOku();
    assert.equal(a.kanallar.trendyol.urunler[digerUrun].kod, '8690000000059');
    assert.equal(a.kanallar.trendyol.bekleyenStok.id, 'q1', 'bekleyen istek kaydı korunur');
  });

  await test('STOK-01 Trendyol stok isteğini reddederse sebebi okunur; kabul edilen satır başarılı sayılır', async () => {
    stokYaniti = { status: 'COMPLETED', items: [
      { status: 'FAILED', requestItem: { barcode: 'RED-1', quantity: 1 }, failureReasons: ['Ürün kilitli olduğu için güncellenemez'] },
      { status: 'SUCCESS', requestItem: { barcode: 'OK-1', quantity: 4 }, failureReasons: [] },
    ] };
    const r = await api.kanalStokSonucu('trendyol', 'q1', [{ urunId: 'a', kod: 'RED-1', stok: 1 }, { urunId: 'b', kod: 'OK-1', stok: 4 }], AbortSignal.timeout(5000));
    assert.deepEqual([...r.basarili], ['OK-1']);
    assert.deepEqual(r.hatalar, ['RED-1: Ürün kilitli olduğu için güncellenemez']);
  });

  await test('KALDIR-01 Panelden kaldırılan ilan önce satışa kapanır; bekleyen istek bitip adet 0 görülünce bağlantı kalkar', async () => {
    const { kanalIslemi } = await vite.ssrLoadModule('/src/lib/kanalPanel.ts');
    const magaza = await depo.magazaOku(true);
    const id = magaza.urunler[0].id;
    const gonder = async (alanlar) => {
      const f = new FormData();
      for (const [k, v] of Object.entries({ kanal: 'trendyol', urunId: id, ...alanlar })) f.set(k, v);
      return decodeURIComponent((await kanalIslemi(f, { ayar: await pd.envanterAyarlariOku(), magaza })).replace(/\+/g, ' '));
    };
    const oku = async () => (await pd.envanterAyarlariOku()).kanallar.trendyol;
    await pd.envanterAyarlariGuncelle((a) => { a.kanallar.trendyol.urunler[id] = { satista: true, kod: 'BEKLEYEN-1', fiyatTakip: false, bildirilen: 0 }; });
    assert.ok((await oku()).bekleyenStok, 'kanal isteği hâlâ beklemede');
    await assert.rejects(gonder({ eylem: 'urun-ayari', kod: 'YENI-KOD', satista: 'on', fiyatTakip: 'koru' }), /onaylanınca/, 'kod değişmez');
    await gonder({ eylem: 'urun-ayari', kod: 'BEKLEYEN-1', fiyatTakip: 'koru' });
    assert.equal((await oku()).urunler[id].satista, false, 'istek beklerken de satışa kapatılabilir');
    assert.match(await gonder({ eylem: 'kanal-disi', deger: 'ac' }), /satışına kapatıldı/);
    assert.deepEqual([(await oku()).urunler[id].kod, (await oku()).urunler[id].kaldir], ['BEKLEYEN-1', true]);
    await pd.envanterAyarlariGuncelle((a) => { delete a.kanallar.trendyol.bekleyenStok; py.kaldirilanlariAyir(a.kanallar.trendyol); });
    assert.equal((await oku()).urunler[id].kod, undefined);
    assert.equal((await oku()).urunler[id].satista, false);
    assert.match(await gonder({ eylem: 'kanal-disi', deger: 'kapat' }), /yeniden Trendyol eşleşmesi bekliyor/, 'geri alınabilir');
  });

  await test('ALIS-01 Onaylı alışların defter günü dosyasız ve topluca kaydedilir; geçersiz gün hiçbirini yazmaz', async () => {
    const fd = await vite.ssrLoadModule('/src/lib/finansDepo.ts');
    const t = await fd.tedarikciKaydet({ ad: 'Test Tedarikçi' });
    const idler = [];
    for (const [no, tarih] of [['F-1', '2026-12-06'], ['F-2', '2026-12-08']]) {
      const x = await fd.alisFaturasiKaydet({ tedarikciId: t.id, no, tarih, kalemler: [{ ad: 'Tencere', adet: 1, birimNet: 100000, kdvOrani: 20 }], ekMaliyet: 0, ekMaliyetKdv: 0 });
      await fd.alisFaturasiOnayla(x.id, {}, false, () => 'elle');
      idler.push(x.id);
    }
    const gunler = async () => (await fd.finansOku()).alisFaturalari.filter((x) => idler.includes(x.id)).map((x) => x.kdvKayitTarihi);
    await assert.rejects(fd.alisKdvKayitlariniGuncelle(idler, '2026-12-07'), /F-2 faturası 08\.12\.2026/);
    await assert.rejects(fd.alisKdvKayitlariniGuncelle(idler, '2999-01-01'), /bugünden sonra/);
    await assert.rejects(fd.alisKdvKayitlariniGuncelle([], '2026-12-08'), /en az bir fatura/);
    assert.deepEqual(await gunler(), [undefined, undefined], 'hata olunca hiçbiri yazılmaz');
    assert.equal((await fd.alisKdvKayitlariniGuncelle(idler, '2026-12-08')).length, 2);
    assert.deepEqual(await gunler(), ['2026-12-08', '2026-12-08']);
    await assert.rejects(fd.alisKdvKayitlariniGuncelle(idler, '2026-12-09'), /en az bir fatura/, 'girilmiş gün topluca değiştirilmez');
  });

  await test('ILAN-01 Kanalda hiç okunamayan kod "bulunamadı" sayılır; hiç eşitlenmemiş kanalda karar verilmez', () => {
    const k = { sonOtomatikApi: new Date().toISOString() };
    assert.equal(py.ilanBulunamadi(k, { kod: '22', satista: true }), true);
    assert.equal(py.ilanBulunamadi(k, { kod: '22', satista: true, bildirilen: 0 }), false);
    assert.equal(py.ilanBulunamadi(k, { kod: '22', satista: false }), false);
    assert.equal(py.ilanBulunamadi({}, { kod: '22', satista: true }), false);
  });

  await test('AG-01 Test yalnız okuma istekleri yaptı', () => assert.deepEqual(disIstek.filter((x) => !x.startsWith('GET ')), []));
} finally {
  globalThis.fetch = gercekFetch;
  await vite.close();
  await sunucu.kapat();
  await psql('postgres', `drop database if exists ${DB} with (force);`).catch(() => undefined);
  if (pgSurec) pgSurec.kill();
  try { fs.rmSync(gecici, { recursive: true, force: true }); } catch { /* süreç kapanırken kilitli kalabilir */ }
}
console.log(`\nQA-07 ürün çekme: ${gecen} geçti, ${kalan} kaldı`);
process.exit(kalan ? 1 : 0);
