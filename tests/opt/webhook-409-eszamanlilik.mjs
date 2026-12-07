/**
 * STAB-01 Paket 3 (§4) — Webhook 409 çakışmaları, eşzamanlı envanter_ayarlari/pazaryeri_kaydet güvenliği
 * ve 6 kritik sipariş-stok birleştirme değişmezi (gerçek yerel PostgreSQL üzerinde).
 *
 * Çalıştırma: node tests/opt/webhook-409-eszamanlilik.mjs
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
  if (/^(SUPABASE|TRENDYOL|HEPSIBURADA|PAYTR|SMTP|CRON|ZAMANLAYICI|PAZARYERI|YONETIM|OTURUM|VERCEL|DIS_SERVIS|ILK_KURULUM)/.test(k)) {
    delete process.env[k];
  }
}
process.env.TZ = 'Europe/Istanbul';

const kok = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const gecici = fs.mkdtempSync(path.join(os.tmpdir(), 'stab01-wh409-'));

const portAcik = (port) => new Promise((r) => { const s = net.connect({ host: '127.0.0.1', port }, () => { s.end(); r(true); }); s.on('error', () => r(false)); });
const bosPort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
let pgSurec;
let pgKlasor;
if (!(await portAcik(Number(process.env.QA_PG_PORT ?? 55439)))) {
  const bin = process.env.QA_PG_BIN ?? 'C:/Program Files/PostgreSQL/18/bin';
  const exe = (ad) => path.join(bin, process.platform === 'win32' ? ad + '.exe' : ad);
  if (fs.existsSync(exe('initdb')) && fs.existsSync(exe('postgres'))) {
    pgKlasor = path.join(gecici, 'pg-data');
    const init = spawnSync(exe('initdb'), ['-D', pgKlasor, '-U', 'qa', '-A', 'trust', '-E', 'UTF8', '--locale=C'], { encoding: 'utf8' });
    if (init.status === 0) {
      const port = await bosPort();
      process.env.QA_PG_PORT = String(port);
      process.env.QA_PG_KULLANICI = 'qa';
      pgSurec = spawn(exe('postgres'), ['-D', pgKlasor, '-p', String(port), '-c', 'listen_addresses=127.0.0.1'], { stdio: 'ignore', windowsHide: true });
      for (let i = 0; i < 60 && !(await portAcik(port)); i++) await new Promise((r) => setTimeout(r, 250));
    }
  }
}

const { psql, baslat, TEST_ANAHTARI } = await import('../yardimci/postgrest-taklit.mjs');
const yedekArac = await import('../../scripts/tam-yedek.mjs');

try {
  await psql('postgres', 'select 1;');
} catch (e) {
  console.log('ATLANDI: yerel PostgreSQL yok (' + e.message.slice(0, 80) + ')');
  process.exit(0);
}

const DB = 'stab01_wh409_test';
let gecen = 0;
let kalan = 0;

async function test(ad, fn) {
  try {
    const not = await fn();
    gecen++;
    console.log(`  PASS  ${ad}${not ? ' · ' + not : ''}`);
  } catch (e) {
    kalan++;
    console.error(`  FAIL  ${ad}\n        → ${e.stack ?? e.message}`);
  }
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

function islem(sunucu, ad, veri, { basla, ek = {} } = {}) {
  return new Promise((tamam, ret) => {
    const klasor = fs.mkdtempSync(path.join(gecici, 'kopya-'));
    const p = spawn(process.execPath, [path.join(kok, 'tests', 'yardimci', 'pg-islem.mjs'), kok, ad, JSON.stringify(veri), String(basla ?? 0)], {
      env: {
        ...process.env,
        SUPABASE_URL: sunucu.url,
        SUPABASE_KEY: 'anon',
        SUPABASE_SUNUCU_ANAHTARI: TEST_ANAHTARI,
        VERI_KLASORU: klasor,
        ...ek,
      },
      windowsHide: true,
      cwd: kok,
    });
    let out = '';
    let err = '';
    p.stdout.on('data', (x) => { out += x; });
    p.stderr.on('data', (x) => { err += x; });
    const sure = setTimeout(() => p.kill(), 120_000);
    p.on('close', () => {
      clearTimeout(sure);
      const s = out.trim().split('\n').at(-1);
      try { tamam(JSON.parse(s)); } catch { ret(new Error('çıktı yok: ' + out.slice(-200) + err.slice(-500))); }
    });
  });
}

const stokOku = async (id) => Number(await psql(DB, `select stok from public.urunler where id = '${id}';`));
const defterToplami = async (id) => Number(await psql(DB, `select coalesce(sum(degisim), 0) from public.stok_hareketleri where urun_id = '${id}';`));

await kur(DB);
const sunucu = await baslat(DB, 0);

// Aynı süreç içi (sıcak sunucu kopyası) sınamaları için Vite SSR yükleyici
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

try {
  // İlk kurulum + 2 test ürününde temiz stok defteri başlangıcı
  await islem(sunucu, 'stok', { id: 'yok', fark: 0 }, { ek: { VERI_KLASORU: yerelVeri, ILK_KURULUM: '1' } });
  const urunSatirlari = (await psql(DB, `select id from public.urunler where durum = 'yayinda' order by id limit 2;`)).trim().split(/\r?\n/);
  const [urunA, urunB] = urunSatirlari;
  assert.ok(urunA && urunB, 'en az 2 yayında test ürünü olmalı');

  const depo = await vite.ssrLoadModule('/src/lib/depo.ts');
  const pyDepo = await vite.ssrLoadModule('/src/lib/pazaryeriDepo.ts');
  const py = await vite.ssrLoadModule('/src/lib/pazaryeri.ts');
  const kb = await vite.ssrLoadModule('/src/lib/kanalBildirim.ts');

  await psql(DB, `update public.urunler set stok = 0 where id in ('${urunA}', '${urunB}');`);
  await psql(DB, `delete from public.stok_hareketleri where urun_id in ('${urunA}', '${urunB}');`);
  await depo.magazaGuncelle((m) => {
    m.urunler.find((u) => u.id === urunA).stok = 20;
    m.urunler.find((u) => u.id === urunB).stok = 15;
  }, 'STAB-01 test açılış sayımı');

  const BARKOD_A = 'STAB01-TY-A';
  const BARKOD_B = 'STAB01-TY-B';
  await pyDepo.envanterAyarlariGuncelle((a) => {
    a.kanallar.trendyol.stokBaslangic = '2026-01-01T00:00:00.000Z';
    a.kanallar.trendyol.urunler[urunA] = { satista: true, kod: BARKOD_A };
    a.kanallar.trendyol.urunler[urunB] = { satista: true, kod: BARKOD_B };
  });

  await test('STAB01-WH-01 Aynı sunucu sürecinde 15 eşzamanlı webhook + 2 sipariş aktarımı sıfır 409 ve sıfır veri kaybıyla tamamlanır', async () => {
    sunucu.sayac.hata.length = 0;
    const istekOnce = sunucu.sayac.istek;

    const bildirimIsleri = Array.from({ length: 15 }, (_, i) =>
      pyDepo.envanterAyarlariGuncelle((a) =>
        kb.bildirimEkle(a.kanallar.trendyol.bildirim, { anahtar: `wh-ici-${i}`, no: String(500000 + i), durum: 'Created' }),
      ),
    );
    const aktarimIsleri = [1, 2].map((n) =>
      pyDepo.pazaryeriAktar('trendyol', [{
        kanal: 'trendyol',
        anahtar: `WH-ICI-${n}`,
        siparisNo: `91000${n}`,
        paketNo: `WH-ICI-${n}`,
        tarih: '2026-12-07T09:00:00.000Z',
        hamDurum: 'Created',
        kalemler: [{ satirId: `wh-ici-s-${n}`, barkod: BARKOD_A, ad: 'Test Ürün A', adet: 1, tutar: 1500, hamDurum: 'Created', kdvOrani: 20 }],
      }], 'excel'),
    );

    await Promise.all([...bildirimIsleri, ...aktarimIsleri]);

    const pt409 = sunucu.sayac.hata.filter((h) => h.includes('PT409'));
    assert.equal(pt409.length, 0, `Aynı süreç içi eşzamanlı yazmalarda PT409 oluşmamalı, oluşan: ${pt409.join(' | ')}`);

    const tazeAyar = await pyDepo.envanterAyarlariOku();
    for (let i = 0; i < 15; i++) {
      assert.ok(tazeAyar.kanallar.trendyol.bildirim.olaylar.some((o) => o.anahtar === `wh-ici-${i}`), `wh-ici-${i} kaybolmamalı`);
    }
    assert.equal(await stokOku(urunA), 18, '2 siparişten toplam 2 adet stok düşmeli');
    assert.equal(await defterToplami(urunA), 18);
    return `${sunucu.sayac.istek - istekOnce} DB isteği, 0× 409`;
  });

  await test('STAB01-WH-02 Birleştirilen ayar kuyruğunda hatalı bir mutasyon yalnızca kendi çağrısını reddeder, komşu bildirimleri bozmaz', async () => {
    const sonuclar = await Promise.allSettled([
      pyDepo.envanterAyarlariGuncelle((a) => kb.bildirimEkle(a.kanallar.trendyol.bildirim, { anahtar: 'wh-izole-1', no: '601', durum: 'Created' })),
      pyDepo.envanterAyarlariGuncelle((a) => { a.kanallar.trendyol.stokBaslangic = 'gecersiz-tarih'; }),
      pyDepo.envanterAyarlariGuncelle((a) => kb.bildirimEkle(a.kanallar.trendyol.bildirim, { anahtar: 'wh-izole-2', no: '602', durum: 'Picking' })),
    ]);
    assert.equal(sonuclar[0].status, 'fulfilled');
    assert.equal(sonuclar[1].status, 'rejected');
    assert.equal(sonuclar[2].status, 'fulfilled');

    const tazeAyar = await pyDepo.envanterAyarlariOku();
    assert.ok(tazeAyar.kanallar.trendyol.bildirim.olaylar.some((o) => o.anahtar === 'wh-izole-1'));
    assert.ok(tazeAyar.kanallar.trendyol.bildirim.olaylar.some((o) => o.anahtar === 'wh-izole-2'));
    assert.equal(tazeAyar.kanallar.trendyol.stokBaslangic, '2026-01-01T00:00:00.000Z');
  });

  await test('STAB01-WH-03 Ayrı sunucu kopyalarından (7 eşzamanlı işletim sistemi süreci) gelen webhook + aktarım patlaması 503 vermeden yakınsar', async () => {
    const basla = Date.now() + 9000;
    const isler = [
      ...Array.from({ length: 5 }, (_, i) =>
        islem(sunucu, 'bildirim', { kanal: 'trendyol', olay: { anahtar: `wh-dis-${i}`, no: String(700000 + i), durum: 'Created' } }, { basla }),
      ),
      ...[1, 2].map((n) =>
        islem(sunucu, 'pyAktar', {
          kanal: 'trendyol',
          siparisler: [{
            kanal: 'trendyol',
            anahtar: `WH-DIS-${n}`,
            siparisNo: `92000${n}`,
            paketNo: `WH-DIS-${n}`,
            tarih: '2026-12-07T09:10:00.000Z',
            hamDurum: 'Created',
            kalemler: [{ satirId: `wh-dis-s-${n}`, barkod: BARKOD_A, ad: 'Test Ürün A', adet: 1, tutar: 1500, hamDurum: 'Created', kdvOrani: 20 }],
          }],
        }, { basla }),
      ),
    ];

    const yanitlar = await Promise.all(isler);
    const hatali = yanitlar.filter((y) => !y.tamam);
    assert.equal(hatali.length, 0, `Çoklu süreç patlamasında hiçbir süreç hata dönmemeli: ${JSON.stringify(hatali)}`);

    const tazeAyar = await pyDepo.envanterAyarlariOku();
    for (let i = 0; i < 5; i++) {
      assert.ok(tazeAyar.kanallar.trendyol.bildirim.olaylar.some((o) => o.anahtar === `wh-dis-${i}`), `wh-dis-${i} kaydedilmiş olmalı`);
    }
    assert.equal(await stokOku(urunA), 16, '2 dış süreç siparişinden 2 adet daha düşmeli (18 -> 16)');
    assert.equal(await defterToplami(urunA), 16);
    return '7/7 ayrı süreç başarılı';
  });

  await test('STAB01-WH-04 Kısmi iptal ve çok kalemli paket: iptal edilen satır stoğa döner, aktif satır ve çoklu kalemler korunur', async () => {
    // 2 farklı SKU + aynı SKU'dan 2 ayrı satır içeren çok kalemli paket (toplam urunA: 2+1=3 adet, urunB: 2 adet)
    await pyDepo.pazaryeriAktar('trendyol', [{
      kanal: 'trendyol',
      anahtar: 'PKT-COKLU-1',
      siparisNo: '930001',
      paketNo: 'PKT-COKLU-1',
      tarih: '2026-12-07T10:00:00.000Z',
      hamDurum: 'Created',
      kalemler: [
        { satirId: 'ck-1', barkod: BARKOD_A, ad: 'Ürün A s1', adet: 2, tutar: 3000, hamDurum: 'Created', kdvOrani: 20 },
        { satirId: 'ck-2', barkod: BARKOD_A, ad: 'Ürün A s2', adet: 1, tutar: 1500, hamDurum: 'Created', kdvOrani: 20 },
        { satirId: 'ck-3', barkod: BARKOD_B, ad: 'Ürün B s3', adet: 2, tutar: 2000, hamDurum: 'Created', kdvOrani: 20 },
      ],
    }], 'excel');
    assert.equal(await stokOku(urunA), 13, 'urunA 16 -> 13');
    assert.equal(await stokOku(urunB), 13, 'urunB 15 -> 13');

    // Aynı paketin mükerrer aktarımı: 0 stok hareketi
    const tekrar = await pyDepo.pazaryeriAktar('trendyol', [{
      kanal: 'trendyol',
      anahtar: 'PKT-COKLU-1',
      siparisNo: '930001',
      paketNo: 'PKT-COKLU-1',
      tarih: '2026-12-07T10:00:00.000Z',
      hamDurum: 'Created',
      kalemler: [
        { satirId: 'ck-1', barkod: BARKOD_A, ad: 'Ürün A s1', adet: 2, tutar: 3000, hamDurum: 'Created', kdvOrani: 20 },
        { satirId: 'ck-2', barkod: BARKOD_A, ad: 'Ürün A s2', adet: 1, tutar: 1500, hamDurum: 'Created', kdvOrani: 20 },
        { satirId: 'ck-3', barkod: BARKOD_B, ad: 'Ürün B s3', adet: 2, tutar: 2000, hamDurum: 'Created', kdvOrani: 20 },
      ],
    }], 'excel');
    assert.equal(tekrar.degismeyen, 1);
    assert.equal(await stokOku(urunA), 13);

    // Kısmi iptal: ck-2 (1 adet urunA) kargo öncesi iptal edildi, diğer satırlar Picking oldu
    await pyDepo.pazaryeriAktar('trendyol', [{
      kanal: 'trendyol',
      anahtar: 'PKT-COKLU-1',
      siparisNo: '930001',
      paketNo: 'PKT-COKLU-1',
      tarih: '2026-12-07T10:00:00.000Z',
      hamDurum: 'Picking',
      kalemler: [
        { satirId: 'ck-1', barkod: BARKOD_A, ad: 'Ürün A s1', adet: 2, tutar: 3000, hamDurum: 'Picking', kdvOrani: 20 },
        { satirId: 'ck-2', barkod: BARKOD_A, ad: 'Ürün A s2', adet: 1, tutar: 1500, hamDurum: 'Cancelled', kdvOrani: 20 },
        { satirId: 'ck-3', barkod: BARKOD_B, ad: 'Ürün B s3', adet: 2, tutar: 2000, hamDurum: 'Picking', kdvOrani: 20 },
      ],
    }], 'excel');
    assert.equal(await stokOku(urunA), 14, 'kısmi iptal edilen 1 adet urunA stoğa dönmeli (13 -> 14)');
    assert.equal(await stokOku(urunB), 13, 'urunB düşümü korunmalı');
    const kayit = await pyDepo.pazaryeriSiparisiOku('trendyol-PKT-COKLU-1');
    assert.equal(kayit.durum, 'hazirlaniyor');
    assert.equal(py.satisTutari(kayit), 5000, 'satış tutarı iptal edilen 1.500 TL satırı dışlamalı');
  });

  await test('STAB01-WH-05 Çok paketli (UnPacked / bölünen) siparişte alt paketler önce listelense bile stok çift düşülmez', async () => {
    await pyDepo.pazaryeriAktar('trendyol', [{
      kanal: 'trendyol',
      anahtar: 'BOL-ANA',
      siparisNo: '940001',
      paketNo: 'BOL-ANA',
      tarih: '2026-12-07T10:30:00.000Z',
      hamDurum: 'Created',
      kalemler: [
        { satirId: 'b-1', barkod: BARKOD_B, ad: 'Ürün B p1', adet: 1, tutar: 1000, hamDurum: 'Created', kdvOrani: 20 },
        { satirId: 'b-2', barkod: BARKOD_B, ad: 'Ürün B p2', adet: 1, tutar: 1000, hamDurum: 'Created', kdvOrani: 20 },
      ],
    }], 'excel');
    assert.equal(await stokOku(urunB), 11, 'ana paket 2 adet düşer (13 -> 11)');

    // Bölünme: alt paketler dizide ana paketten ÖNCE gelse bile ana paket önce bolundu işlenmeli ve net stok değişimi 0 olmalı
    await pyDepo.pazaryeriAktar('trendyol', [
      {
        kanal: 'trendyol',
        anahtar: 'BOL-ALT-1',
        siparisNo: '940001',
        paketNo: 'BOL-ALT-1',
        asilPaketler: ['BOL-ANA'],
        tarih: '2026-12-07T10:30:00.000Z',
        hamDurum: 'Picking',
        kalemler: [{ satirId: 'b-1', barkod: BARKOD_B, ad: 'Ürün B p1', adet: 1, tutar: 1000, hamDurum: 'Picking', kdvOrani: 20 }],
      },
      {
        kanal: 'trendyol',
        anahtar: 'BOL-ALT-2',
        siparisNo: '940001',
        paketNo: 'BOL-ALT-2',
        asilPaketler: ['BOL-ANA'],
        tarih: '2026-12-07T10:30:00.000Z',
        hamDurum: 'Picking',
        kalemler: [{ satirId: 'b-2', barkod: BARKOD_B, ad: 'Ürün B p2', adet: 1, tutar: 1000, hamDurum: 'Picking', kdvOrani: 20 }],
      },
      {
        kanal: 'trendyol',
        anahtar: 'BOL-ANA',
        siparisNo: '940001',
        paketNo: 'BOL-ANA',
        tarih: '2026-12-07T10:30:00.000Z',
        hamDurum: 'UnPacked',
        kalemler: [
          { satirId: 'b-1', barkod: BARKOD_B, ad: 'Ürün B p1', adet: 1, tutar: 1000, hamDurum: 'UnPacked', kdvOrani: 20 },
          { satirId: 'b-2', barkod: BARKOD_B, ad: 'Ürün B p2', adet: 1, tutar: 1000, hamDurum: 'UnPacked', kdvOrani: 20 },
        ],
      },
    ], 'excel');

    assert.equal(await stokOku(urunB), 11, 'bölünmede net ek stok düşümü 0 olmalı');
    const ana = await pyDepo.pazaryeriSiparisiOku('trendyol-BOL-ANA');
    assert.equal(ana.durum, 'bolundu');
    assert.equal(ana.kalemler.reduce((t, k) => t + k.dusulen, 0), 0);
  });

  await test('STAB01-WH-06 Sıra dışı olaylar, kabul edilen kanal iadesi ve kargo sonrası teslim edilememe stok güvenliğini bozmaz', async () => {
    const magaza = await depo.magazaOku(true);
    const ayar = await pyDepo.envanterAyarlariOku();

    // 1) API kaynağında sıra dışı olay: önce Shipped (12:00), sonra gecikmiş damgasız/eski Picking (11:55) gelir
    const ilk = py.birlestir([{
      kanal: 'trendyol',
      anahtar: 'SIRA-1',
      siparisNo: '950001',
      paketNo: 'SIRA-1',
      tarih: '2026-12-07T11:50:00.000Z',
      guncelleme: '2026-12-07T12:00:00.000Z',
      hamDurum: 'Shipped',
      kalemler: [{ satirId: 'sr-1', barkod: BARKOD_A, ad: 'Ürün A', adet: 1, tutar: 1500, hamDurum: 'Shipped', kdvOrani: 20 }],
    }], new Map(), magaza, ayar, 'api', '2026-12-07T12:01:00.000Z', new Map(), new Map(), false, { ortam: 'canli' });
    assert.equal(ilk.kayitlar[0].durum, 'kargoda');
    assert.equal(ilk.ozet.stok.get(urunA), -1);

    // Eski damgalı (11:55 < 12:00) olay tamamen yoksayılır; damgasız eski durum gelse bile 'kargoda' korunur
    const mevcutHarita = new Map([[ilk.kayitlar[0].id, ilk.kayitlar[0]]]);
    const gecikmisDamgasiz = py.birlestir([{
      kanal: 'trendyol',
      anahtar: 'SIRA-1',
      siparisNo: '950001',
      paketNo: 'SIRA-1',
      tarih: '2026-12-07T11:50:00.000Z',
      guncelleme: '2026-12-07T12:00:00.000Z',
      hamDurum: 'Picking',
      kalemler: [{ satirId: 'sr-1', barkod: BARKOD_A, ad: 'Ürün A', adet: 1, tutar: 1500, hamDurum: 'Picking', kdvOrani: 20 }],
    }], mevcutHarita, magaza, ayar, 'api', '2026-12-07T12:02:00.000Z', new Map(), new Map(), false, { ortam: 'canli' });
    assert.equal(gecikmisDamgasiz.kayitlar[0]?.durum ?? ilk.kayitlar[0].durum, 'kargoda');
    assert.equal(gecikmisDamgasiz.ozet.stok.size, 0, 'sıra dışı olay ek stok hareketi üretmemeli');

    // 2) Gerçek DB üzerinde: kargo öncesi iptal vs kargo sonrası teslim edilememe vs kanalIadeId iade koruması
    await pyDepo.pazaryeriAktar('trendyol', [
      {
        kanal: 'trendyol', anahtar: 'FIN-IPTAL', siparisNo: '960001', paketNo: 'FIN-IPTAL',
        tarih: '2026-12-07T12:10:00.000Z', hamDurum: 'Created',
        kalemler: [{ satirId: 'fi-1', barkod: BARKOD_A, ad: 'Ürün A', adet: 1, tutar: 1500, hamDurum: 'Created', kdvOrani: 20 }],
      },
      {
        kanal: 'trendyol', anahtar: 'FIN-DONUS', siparisNo: '960002', paketNo: 'FIN-DONUS',
        tarih: '2026-12-07T12:10:00.000Z', hamDurum: 'Shipped',
        kalemler: [{ satirId: 'fd-1', barkod: BARKOD_A, ad: 'Ürün A', adet: 1, tutar: 1500, hamDurum: 'Shipped', kdvOrani: 20 }],
      },
      {
        kanal: 'trendyol', anahtar: 'FIN-IADE', siparisNo: '960003', paketNo: 'FIN-IADE',
        tarih: '2026-12-07T12:10:00.000Z', hamDurum: 'Delivered',
        kalemler: [{ satirId: 'fr-1', barkod: BARKOD_A, ad: 'Ürün A', adet: 1, tutar: 1500, hamDurum: 'Delivered', kdvOrani: 20 }],
      },
    ], 'excel');
    assert.equal(await stokOku(urunA), 11, '3 sipariş 3 adet düşer (14 -> 11)');

    // Kargo öncesi iptal: stok ANINDA geri döner (11 -> 12); kargodaki teslim-edilemedi: fiziksel kontrol bekler (stok 12 kalır!)
    await pyDepo.pazaryeriAktar('trendyol', [
      {
        kanal: 'trendyol', anahtar: 'FIN-IPTAL', siparisNo: '960001', paketNo: 'FIN-IPTAL',
        tarih: '2026-12-07T12:10:00.000Z', hamDurum: 'Cancelled',
        kalemler: [{ satirId: 'fi-1', barkod: BARKOD_A, ad: 'Ürün A', adet: 1, tutar: 1500, hamDurum: 'Cancelled', kdvOrani: 20 }],
      },
      {
        kanal: 'trendyol', anahtar: 'FIN-DONUS', siparisNo: '960002', paketNo: 'FIN-DONUS',
        tarih: '2026-12-07T12:10:00.000Z', hamDurum: 'UnDelivered',
        kalemler: [{ satirId: 'fd-1', barkod: BARKOD_A, ad: 'Ürün A', adet: 1, tutar: 1500, hamDurum: 'UnDelivered', kdvOrani: 20 }],
      },
    ], 'excel');
    assert.equal(await stokOku(urunA), 12, 'yalnız kargo öncesi iptal stoğa otomatik döner');
    const donusKaydi = await pyDepo.pazaryeriSiparisiOku('trendyol-FIN-DONUS');
    assert.equal(py.iadeBekliyor(donusKaydi), true, 'teslim edilemeyen kargo depo fiziksel kontrolü beklemeli');

    // Kanal iadesi kabul edildi (kanalIadeId): stok değişmez, arkadan gelen Delivered paketi iadeyi ezmez, depo onayıyla 1 kez stoğa döner
    const iadeSonuc = await pyDepo.pazaryeriKanalIadesiIsle('trendyol-FIN-IADE', {
      iadeId: 'CLAIM-960003', barkod: BARKOD_A, adet: 1, urun: 'Ürün A', tarih: '2026-12-07T13:00:00.000Z',
    });
    assert.equal(iadeSonuc, 'islendi');
    assert.equal(await stokOku(urunA), 12, 'iade talebi fiziksel kontrol öncesi stoğu artırmamalı');

    // Paket API'si hâlâ Delivered döndürse bile kanalIadeId korunur
    await pyDepo.pazaryeriAktar('trendyol', [{
      kanal: 'trendyol', anahtar: 'FIN-IADE', siparisNo: '960003', paketNo: 'FIN-IADE',
      tarih: '2026-12-07T12:10:00.000Z', hamDurum: 'Delivered',
      kalemler: [{ satirId: 'fr-1', barkod: BARKOD_A, ad: 'Ürün A', adet: 1, tutar: 1500, hamDurum: 'Delivered', kdvOrani: 20 }],
    }], 'excel');
    const korunanIade = await pyDepo.pazaryeriSiparisiOku('trendyol-FIN-IADE');
    assert.equal(korunanIade.durum, 'iade', 'kanalIadeId olan iade kaydı Delivered ile geri alınmamalı');

    // Depo fiziksel kontrolü: satılabilir onayıyla +1 stoğa döner (12 -> 13)
    await pyDepo.pazaryeriKalemIsle('trendyol-FIN-IADE', korunanIade.surum, korunanIade.kalemler[0].anahtar, { tur: 'iade', satilabilir: true });
    assert.equal(await stokOku(urunA), 13);
    assert.equal(await defterToplami(urunA), 13, 'urunA stok defteri toplamı güncel stokla birebir aynı olmalı');
    assert.equal(await defterToplami(urunB), await stokOku(urunB), 'urunB stok defteri toplamı güncel stokla birebir aynı olmalı');
  });

  await test('STAB01-WH-07 bildirimSenkronTetikle eşzamanlı 10 webhook tetiklemesini 1 aktif + 1 takip turunda birleştirir ve kilit beklemesini yönetir', async () => {
    const pySenkron = await vite.ssrLoadModule('/src/lib/pazaryeriSenkron.ts');
    let calismaSayisi = 0;
    const calistir = async () => {
      calismaSayisi++;
      await new Promise((r) => setTimeout(r, 40));
      return { durum: 'tamam' };
    };
    await Promise.all(Array.from({ length: 10 }, () => pySenkron.bildirimSenkronTetikle(calistir, 20)));
    assert.equal(calismaSayisi, 2, 'ilk tetikleme sürerken gelen 9 ek bildirim tek takip turunda birleşmeli (1 + 1 = 2)');

    let kilitDeneme = 0;
    await pySenkron.bildirimSenkronTetikle(async () => {
      kilitDeneme++;
      return { durum: kilitDeneme === 1 ? 'bekliyor' : 'tamam' };
    }, 20);
    assert.equal(kilitDeneme, 2, 'başka süreç kilidi tutuyorsa kısa bekleme sonrası yeniden denenmeli');
  });
} finally {
  await vite.close();
  await sunucu.kapat();
  await psql('postgres', `drop database if exists ${DB} with (force);`).catch(() => {});
  if (pgSurec) {
    pgSurec.kill();
    await new Promise((r) => pgSurec.once('close', r));
  }
  fs.rmSync(gecici, { recursive: true, force: true });
}

console.log(`\nSTAB-01 Paket 3 (Webhook 409 & Stok Veri Güvenliği): ${gecen} geçti, ${kalan} kaldı`);
process.exit(kalan ? 1 : 0);
