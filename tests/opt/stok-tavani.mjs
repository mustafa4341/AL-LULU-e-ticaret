/**
 * STAB-01 Paket 5 (§3) — Gerçek depo stoğu + kanal satış limiti (tavan). 07.12.2026.
 *
 * Canlı veride görülen sorun: mağaza sahibi Trendyol'da "son 3" göstermek için 6 L Fissler'in stoğunu her satıştan sonra elle 3'e
 * tamamlıyordu (7 günde 7 "hızlı stok düzeltme" + 6 "Trendyol panelinden alındı"). Depo adedi gerçek sayım değil, vitrin adedi oldu.
 *
 * Bu paket kanıtlar:
 *  1) Önce hata: limit olmadan, satıştan sonra kanalda 3 → 2 düşen adet 4 dk sonra "elle değişti" sayılıp depoya alınır (20 → 2).
 *  2) Limitli üründe aynı akış depoyu EZMEZ (19 kalır) ve kanal 3'e geri tamamlanır; bekleme süresi (aktarılmamış sipariş koruması) korunur.
 *  3) Kanala giden adet hiçbir zaman satılabilir adedi (web rezervasyonu düşülmüş) aşmaz; ek ilanlar ve güvenlik payı birlikte çalışır.
 *  4) Trendyol + Hepsiburada aynı anda satış (gerçek PostgreSQL, eşzamanlı aktarım): stok bir kez düşer, eksiye inmez, hedefler limitli.
 *  5) Form doğrulaması: hatalı satırda hiçbir limit yazılmaz; bağlı olmayan ilana limit verilmez; boş = limit kaldır.
 * Çalıştırma: node tests/opt/stok-tavani.mjs (yerel PostgreSQL yoksa geçici küme açar; o da yoksa ATLANDI → çalıştırıcı NOT-RUN sayar)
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
const gecici = fs.mkdtempSync(path.join(os.tmpdir(), 'stab01-tavan-'));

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

const DB = 'stab01_tavan_test';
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
function islem(sunucu, ad, veri, ek = {}) {
  return new Promise((tamam, ret) => {
    const klasor = fs.mkdtempSync(path.join(gecici, 'kopya-'));
    const p = spawn(process.execPath, [path.join(kok, 'tests', 'yardimci', 'pg-islem.mjs'), kok, ad, JSON.stringify(veri), '0'], {
      env: { ...process.env, SUPABASE_URL: sunucu.url, SUPABASE_KEY: 'anon', SUPABASE_SUNUCU_ANAHTARI: TEST_ANAHTARI, VERI_KLASORU: klasor, ...ek },
      windowsHide: true, cwd: kok,
    });
    let out = ''; let err = '';
    p.stdout.on('data', (x) => { out += x; }); p.stderr.on('data', (x) => { err += x; });
    const sure = setTimeout(() => p.kill(), 120_000);
    p.on('close', () => { clearTimeout(sure); const s = out.trim().split('\n').at(-1); try { tamam(JSON.parse(s)); } catch { ret(new Error('çıktı yok: ' + out.slice(-200) + err.slice(-500))); } });
  });
}
const stokOku = async (id) => Number(await psql(DB, `select stok from public.urunler where id = '${id}';`));
const defterToplami = async (id) => Number(await psql(DB, `select coalesce(sum(degisim), 0) from public.stok_hareketleri where urun_id = '${id}';`));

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
const DK = 60_000;

try {
  const py = await vite.ssrLoadModule('/src/lib/pazaryeri.ts');
  const dis = await vite.ssrLoadModule('/src/lib/kanalDisDegisim.ts');
  const sen = await vite.ssrLoadModule('/src/lib/pazaryeriSenkron.ts');

  /* ---------------- Saf kurallar ---------------- */

  await test('TAVAN-01 Kanala giden adet = min(satılabilir − güvenlik payı, limit); limit yoksa eskisi gibi; satışa kapalıysa 0; ek ilan da limitli', () => {
    const a = py.bosAyarlar().kanallar.trendyol;
    a.urunler.u1 = { satista: true, kod: 'B1', stokTavani: 3, ekIlanlar: [{ kod: 'B1-EK', satista: true }] };
    a.urunler.u2 = { satista: true, kod: 'B2' };
    a.urunler.u3 = { satista: false, kod: 'B3', stokTavani: 3 };
    a.urunler.u4 = { satista: true, kod: 'B4', stokTavani: 5 };
    const stok = new Map([['u1', 20], ['u2', 20], ['u3', 20], ['u4', 2]]);
    const h = Object.fromEntries(sen.stokHedefleri('trendyol', a, stok).hedefler.map((k) => [k.kod, k.stok]));
    assert.deepEqual(h, { B1: 3, 'B1-EK': 3, B2: 20, B3: 0, B4: 2 }, 'depo 20 limit 3 → 3; depo 2 limit 5 → 2 (limit fazla satış yaratmaz)');
    a.guvenlikPayi = 18;
    const h2 = Object.fromEntries(sen.stokHedefleri('trendyol', a, stok).hedefler.map((k) => [k.kod, k.stok]));
    assert.equal(h2.B1, 2, 'güvenlik payı 18: 20 − 18 = 2 < limit 3');
    assert.equal(py.kanalUrunHedefStok(20, { ...a, guvenlikPayi: 0 }, 'u1'), 3);
    assert.equal(py.kanalUrunHedefStok(20, { ...a, guvenlikPayi: 0 }, 'yok'), 20);
  });

  await test('TAVAN-02 Önce hata: limitsiz üründe satış sonrası 3 → 2, 4 dk sonra "elle değişti" sayılır ve depo 20 → 2 olurdu (vitrin adedi depoya yazılır)', () => {
    const a = py.bosAyarlar().kanallar.trendyol;
    a.urunler.u1 = { satista: true, kod: 'B1', bildirilen: 3, sonHedef: 3 };
    const hedef = [{ urunId: 'u1', kod: 'B1', stok: 3 }];
    const T0 = Date.parse('2026-12-07T10:00:00Z');
    let plan = dis.disStokPolitikasiUygula(a, dis.disStokPlani(a, hedef, new Map([['B1', { stok: 2 }]]), T0));
    assert.equal(plan[0].tur, 'aday');
    a.urunler.u1.disStok = { stok: 2, tarih: new Date(T0).toISOString() };
    plan = dis.disStokPolitikasiUygula(a, dis.disStokPlani(a, hedef, new Map([['B1', { stok: 2 }]]), T0 + 5 * DK));
    assert.equal(plan[0].tur, 'al', 'limitsiz üründe eski davranış: depoya alınır');
    assert.equal(dis.disStokYeniToplam(19, 19, 2, 0), 2, 'depo 19 iken kanal adedi 2 depoya yazılırsa 17 adet "kaybolur"');
  });

  await test('TAVAN-03 Limitli üründe aynı akış: bekleme korunur (aday/bekle), süre dolunca "yoksay" — depoya alınmaz, kanal hedefe tamamlanır', () => {
    for (const politika of ['otomatik', 'onayli', 'kapali']) {
      const a = py.bosAyarlar().kanallar.trendyol;
      a.disStokPolitikasi = politika;
      a.urunler.u1 = { satista: true, kod: 'B1', bildirilen: 3, sonHedef: 3, stokTavani: 3 };
      const hedef = [{ urunId: 'u1', kod: 'B1', stok: 3 }];
      const ilan = new Map([['B1', { stok: 2 }]]);
      const T0 = Date.parse('2026-12-07T10:00:00Z');
      let plan = dis.disStokPolitikasiUygula(a, dis.disStokPlani(a, hedef, ilan, T0));
      assert.equal(plan[0]?.tur, 'aday', `${politika}: ilk görülen düşüş bekletilir (aktarılmamış sipariş koruması)`);
      assert.deepEqual(sen.stokGonderilecekler(a, hedef, ilan, { artisAcik: true, bekletilen: new Set(['u1']) }), [], 'beklerken gönderim yok');
      a.urunler.u1.disStok = { stok: 2, tarih: new Date(T0).toISOString() };
      plan = dis.disStokPolitikasiUygula(a, dis.disStokPlani(a, hedef, ilan, T0 + 2 * DK));
      assert.equal(plan[0].tur, 'bekle');
      plan = dis.disStokPolitikasiUygula(a, dis.disStokPlani(a, hedef, ilan, T0 + 5 * DK));
      assert.equal(plan[0].tur, 'yoksay', `${politika}: süre dolunca depoya ALINMAZ`);
      // disStoklariIsle'nin "yoksay" işlemi: aday silinir, önceki hedef unutulur, kanaldaki adet okunan olarak yazılır
      delete a.urunler.u1.disStok; delete a.urunler.u1.sonHedef; a.urunler.u1.bildirilen = 2;
      assert.deepEqual(sen.stokGonderilecekler(a, hedef, ilan, { artisAcik: true }), hedef, `${politika}: kanal 2 → 3'e tamamlanır`);
      assert.deepEqual(sen.stokGonderilecekler(a, hedef, ilan, { artisAcik: false }), [], 'artış kapalıyken (ör. bir kanalın aktarımı başarısız) tamamlama YAPILMAZ');
    }
  });

  await test('TAVAN-04 Limitli ilanda kanal panelinden ARTIRILAN adet (3 → 10) depoya alınmaz; bekleme sonrası limit geri yazılır', () => {
    const a = py.bosAyarlar().kanallar.trendyol;
    a.urunler.u1 = { satista: true, kod: 'B1', bildirilen: 3, sonHedef: 3, stokTavani: 3, disStok: { stok: 10, tarih: '2026-12-07T09:00:00Z' } };
    const hedef = [{ urunId: 'u1', kod: 'B1', stok: 3 }];
    const ilan = new Map([['B1', { stok: 10 }]]);
    const plan = dis.disStokPolitikasiUygula(a, dis.disStokPlani(a, hedef, ilan, Date.parse('2026-12-07T10:00:00Z')));
    assert.equal(plan[0].tur, 'yoksay');
    assert.deepEqual(sen.stokGonderilecekler(a, hedef, ilan, { artisAcik: false }), hedef, 'azalış (10 → 3) artış kapalıyken de gider');
  });

  await test('TAVAN-05 Form: boş = limiti kaldır, hatalı değer ya da bağlı olmayan ilan → hiçbir satır yazılmaz; değişen limit önceki hedefi unutturur', () => {
    const ayar = py.bosAyarlar();
    ayar.kanallar.trendyol.urunler.u1 = { satista: true, kod: 'B1', sonHedef: 7 };
    ayar.kanallar.trendyol.urunler.u2 = { satista: true, kod: 'B2', stokTavani: 4 };
    ayar.kanallar.hepsiburada.urunler.u1 = { satista: true };
    let s = py.stokTavaniUygula(structuredClone(ayar), [{ kanal: 'trendyol', urunId: 'u1', deger: '0' }]);
    assert.equal(s.degisen, 0); assert.ok(s.hatalar[0].includes('1 ile 20.000'));
    for (const kotu of ['-2', '3.5', 'abc', '20001']) assert.ok(py.stokTavaniUygula(structuredClone(ayar), [{ kanal: 'trendyol', urunId: 'u1', deger: kotu }]).hatalar.length, kotu);
    const kopya = structuredClone(ayar);
    s = py.stokTavaniUygula(kopya, [{ kanal: 'trendyol', urunId: 'u1', deger: '3' }, { kanal: 'hepsiburada', urunId: 'u1', deger: '2' }]);
    assert.ok(s.hatalar[0].includes('bağlı olmayan'), 'HB ilanı bağlı değil');
    assert.equal(kopya.kanallar.trendyol.urunler.u1.stokTavani, undefined, 'bir satır hatalıysa diğeri de yazılmaz (yarım kayıt yok)');
    s = py.stokTavaniUygula(kopya, [{ kanal: 'trendyol', urunId: 'u1', deger: '3' }, { kanal: 'trendyol', urunId: 'u2', deger: '' }]);
    assert.equal(s.degisen, 2);
    assert.equal(kopya.kanallar.trendyol.urunler.u1.stokTavani, 3);
    assert.equal(kopya.kanallar.trendyol.urunler.u1.sonHedef, undefined, 'yeni limit bir sonraki eşitlemede yazılsın');
    assert.equal(kopya.kanallar.trendyol.urunler.u2.stokTavani, undefined, 'boş → limit kaldırıldı');
    assert.equal(py.stokTavaniUygula(kopya, [{ kanal: 'trendyol', urunId: 'u1', deger: '3' }]).degisen, 0, 'aynı değer: değişiklik yok');
    assert.doesNotThrow(() => py.EnvanterAyarSema ? py.EnvanterAyarSema.parse(kopya) : null);
  });

  await test('TAVAN-06 Panel tek kaynak: kanal ekranı ve Trendyol ilan listesi aynı hesabı (kanalUrunHedefStok) kullanır; ayrı sayfa açılmadı', () => {
    const oku = (d) => fs.readFileSync(path.join(kok, d), 'utf8');
    assert.match(oku('src/lib/kanalPanel.ts'), /kanalUrunHedefStok\(/);
    assert.match(oku('src/pages/yonetim/kanallar/ilanlar/trendyol.astro'), /kanalUrunHedefStok\(u\.stok, k, u\.id\)/);
    assert.match(oku('src/pages/yonetim/urunler/stok.astro'), /name=\{`tavan:\$\{k\}:\$\{u\.id\}`\}/);
    assert.ok(!fs.existsSync(path.join(kok, 'src/pages/yonetim/urunler/tavan.astro')));
  });

  /* ---------------- Gerçek PostgreSQL senaryosu ---------------- */
  await islem(sunucu, 'stok', { id: 'yok', fark: 0 }, { VERI_KLASORU: yerelVeri, ILK_KURULUM: '1' });
  const [urunA, urunB] = (await psql(DB, `select id from public.urunler where durum = 'yayinda' order by id limit 2;`)).trim().split(/\r?\n/);
  assert.ok(urunA && urunB, 'en az 2 yayında test ürünü olmalı');
  const depo = await vite.ssrLoadModule('/src/lib/depo.ts');
  const pyDepo = await vite.ssrLoadModule('/src/lib/pazaryeriDepo.ts');
  await psql(DB, `update public.urunler set stok = 0 where id in ('${urunA}', '${urunB}'); delete from public.stok_hareketleri where urun_id in ('${urunA}', '${urunB}');`);
  await depo.magazaGuncelle((m) => { m.urunler.find((u) => u.id === urunA).stok = 20; m.urunler.find((u) => u.id === urunB).stok = 15; }, 'Tavan testi açılış sayımı');
  await pyDepo.envanterAyarlariGuncelle((a) => {
    for (const k of ['trendyol', 'hepsiburada']) a.kanallar[k].stokBaslangic = '2026-01-01T00:00:00.000Z';
    a.kanallar.trendyol.urunler[urunA] = { satista: true, kod: 'TAVAN-TY-A', stokTavani: 3, bildirilen: 3, sonHedef: 3 };
    a.kanallar.trendyol.urunler[urunB] = { satista: true, kod: 'TAVAN-TY-B', bildirilen: 15, sonHedef: 15 };
    a.kanallar.hepsiburada.urunler[urunA] = { satista: true, kod: 'TAVAN-HB-A', stokTavani: 2, bildirilen: 2, sonHedef: 2 };
  });
  const katalog = async () => {
    const m = await depo.magazaOku(true);
    return { surum: m.surum, satilabilir: new Map(m.urunler.map((u) => [u.id, u.stok])), urunAdlari: new Map(m.urunler.map((u) => [u.id, u.kisaAd])), urunler: new Map(m.urunler.map((u) => [u.id, u])) };
  };
  const hazirla = async (ilanlarTY, ilanlarHB) => {
    const [kat, ayar] = await Promise.all([katalog(), pyDepo.envanterAyarlariOku()]);
    const h = new Map();
    for (const [k, ilanlar] of [['trendyol', ilanlarTY], ['hepsiburada', ilanlarHB]]) {
      const hedefler = sen.stokHedefleri(k, ayar.kanallar[k], kat.satilabilir, kat.urunAdlari).hedefler.filter((x) => ilanlar.has(x.kod));
      h.set(k, { katalog: kat, hedefler, ilanlar, uyarilar: [], notlar: [] });
    }
    return h;
  };
  const siparis = (k, no, kod, adet = 1) => ({
    kanal: k, anahtar: `${k}-${no}`, siparisNo: no, paketNo: no, tarih: '2026-12-07T09:00:00.000Z', hamDurum: 'Created',
    kalemler: [{ satirId: `${no}-1`, ...(k === 'trendyol' ? { barkod: kod } : { stokKodu: kod }), ad: 'Test', adet, tutar: 1000 * adet, hamDurum: 'Created', kdvOrani: 20 }],
  });

  await test('TAVAN-DB-01 Trendyol + Hepsiburada aynı anda satış (eşzamanlı aktarım): depo bir kez ve doğru düşer, defter tutarlı, hedefler limitli', async () => {
    await Promise.all([
      pyDepo.pazaryeriAktar('trendyol', [siparis('trendyol', '7001', 'TAVAN-TY-A')], 'excel'),
      pyDepo.pazaryeriAktar('hepsiburada', [siparis('hepsiburada', '7002', 'TAVAN-HB-A')], 'excel'),
      pyDepo.pazaryeriAktar('trendyol', [siparis('trendyol', '7001', 'TAVAN-TY-A')], 'excel'), // aynı paket tekrar gelir
    ]);
    assert.equal(await stokOku(urunA), 18, '2 farklı kanaldan 2 satış; tekrar gelen paket ikinci kez düşmez');
    assert.equal(await defterToplami(urunA), 18, 'stok defteri = depo');
    const h = await hazirla(new Map([['TAVAN-TY-A', { stok: 2 }], ['TAVAN-TY-B', { stok: 15 }]]), new Map([['TAVAN-HB-A', { stok: 1 }]]));
    assert.equal(h.get('trendyol').hedefler.find((x) => x.urunId === urunA).stok, 3);
    assert.equal(h.get('hepsiburada').hedefler.find((x) => x.urunId === urunA).stok, 2);
  });

  await test('TAVAN-DB-02 Satış sonrası kanalda 3 → 2: disStoklariIsle depoyu EZMEZ (18 kalır), bekleme sonrası limit yeniden gönderilir', async () => {
    const ilanTY = new Map([['TAVAN-TY-A', { stok: 2 }], ['TAVAN-TY-B', { stok: 15 }]]);
    const ilanHB = new Map([['TAVAN-HB-A', { stok: 1 }]]);
    let ozet = [];
    let bekletilen = await sen.disStoklariIsle(await hazirla(ilanTY, ilanHB), ozet);
    assert.ok(bekletilen.get('trendyol')?.has(urunA) && bekletilen.get('hepsiburada')?.has(urunA), 'ilk görülen düşüş bekletilir');
    // 5 dk geçmiş gibi: adayların zamanı geri alınır
    await pyDepo.envanterAyarlariGuncelle((a) => { for (const k of ['trendyol', 'hepsiburada']) { const e = a.kanallar[k].urunler[urunA]; if (e.disStok) e.disStok.tarih = new Date(Date.now() - 5 * DK).toISOString(); } });
    ozet = [];
    bekletilen = await sen.disStoklariIsle(await hazirla(ilanTY, ilanHB), ozet);
    assert.equal(await stokOku(urunA), 18, 'depo kanal adediyle (2 / 1) EZİLMEDİ');
    assert.equal(ozet.filter((x) => x.includes('siteye alındı')).length, 0, 'günlüğe "siteye alındı" yazılmadı');
    assert.ok(!bekletilen.get('trendyol')?.has(urunA));
    const ayar = await pyDepo.envanterAyarlariOku();
    for (const [k, ilan, hedef] of [['trendyol', ilanTY, 3], ['hepsiburada', ilanHB, 2]]) {
      const e = ayar.kanallar[k].urunler[urunA];
      assert.equal(e.disStok, undefined); assert.equal(e.sonHedef, undefined);
      const h = (await hazirla(ilanTY, ilanHB)).get(k).hedefler;
      const giden = sen.stokGonderilecekler(ayar.kanallar[k], h, ilan, { artisAcik: true });
      assert.deepEqual(giden.filter((x) => x.urunId === urunA).map((x) => x.stok), [hedef], `${k} limite tamamlanır`);
    }
  });

  await test('TAVAN-DB-03 Regresyon: limitsiz üründe kanal panelinde değiştirilen adet eskisi gibi depoya alınır (15 → 10)', async () => {
    const ilanTY = new Map([['TAVAN-TY-A', { stok: 3 }], ['TAVAN-TY-B', { stok: 10 }]]);
    const ilanHB = new Map([['TAVAN-HB-A', { stok: 2 }]]);
    await sen.disStoklariIsle(await hazirla(ilanTY, ilanHB), []);
    await pyDepo.envanterAyarlariGuncelle((a) => { const e = a.kanallar.trendyol.urunler[urunB]; assert.ok(e.disStok, 'aday kaydedildi'); e.disStok.tarih = new Date(Date.now() - 5 * DK).toISOString(); });
    const ozet = [];
    await sen.disStoklariIsle(await hazirla(ilanTY, ilanHB), ozet);
    assert.equal(await stokOku(urunB), 10);
    assert.equal(await defterToplami(urunB), 10, 'değişiklik stok defterine yazıldı');
    assert.ok(ozet.some((x) => x.includes('siteye alındı')));
    assert.equal(await stokOku(urunA), 18, 'limitli ürün etkilenmedi');
  });

  await test('TAVAN-DB-04 Depo limitin altına inince kanala depodaki kadar gider (fazla satış yok): depo 2, limit 3 → 2', async () => {
    await depo.magazaGuncelle((m) => { m.urunler.find((u) => u.id === urunA).stok = 2; }, 'Tavan testi sayım');
    const h = await hazirla(new Map([['TAVAN-TY-A', { stok: 3 }]]), new Map([['TAVAN-HB-A', { stok: 2 }]]));
    assert.equal(h.get('trendyol').hedefler.find((x) => x.urunId === urunA).stok, 2);
    const ayar = await pyDepo.envanterAyarlariOku();
    const giden = sen.stokGonderilecekler(ayar.kanallar.trendyol, h.get('trendyol').hedefler, h.get('trendyol').ilanlar, { artisAcik: false });
    assert.deepEqual(giden.map((x) => [x.kod, x.stok]), [['TAVAN-TY-A', 2]], 'azalış hemen gider');
  });
} finally {
  await vite.close();
  await sunucu.kapat();
  await psql('postgres', `drop database if exists ${DB} with (force);`).catch(() => {});
  if (pgSurec) { pgSurec.kill(); await new Promise((r) => pgSurec.once('close', r)); }
  fs.rmSync(gecici, { recursive: true, force: true });
}

console.log(`\nSTAB-01 Paket 5 (gerçek depo stoğu + kanal satış limiti): ${gecen} geçti, ${kalan} kaldı`);
process.exit(kalan ? 1 : 0);
