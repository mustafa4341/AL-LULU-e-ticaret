/**
 * AL LULU HOME — Fatura taslağı ve fatura kaydı: GERÇEK PostgreSQL üzerinde eşzamanlılık ve kalıcılık (izole test veritabanı).
 * Ayrı süreçler ayrı sunucu kopyası gibi davranır (Vercel'de iki fonksiyon örneği / iki sekme / iki cihaz). Canlı veritabanına bağlanmaz.
 * Gerekli: yerel PostgreSQL (QA_PG_PORT, varsayılan 55439, kullanıcı qa). Erişilemezse ATLANIR.
 * Çalıştırma: node tests/fatura-veritabani.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

for (const k of Object.keys(process.env)) if (/^(SUPABASE|TRENDYOL|HEPSIBURADA|PAYTR|SMTP|CRON|ZAMANLAYICI|PAZARYERI|VERCEL)/.test(k)) delete process.env[k];
const kok = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gecici = fs.mkdtempSync(path.join(os.tmpdir(), 'fatura-db-'));
const { psql, baslat, TEST_ANAHTARI } = await import('./yardimci/postgrest-taklit.mjs');
const yedekArac = await import('../scripts/tam-yedek.mjs');
try { await psql('postgres', 'select 1;'); } catch (e) { console.log('ATLANDI: yerel PostgreSQL yok (' + e.message.slice(0, 80) + ')'); process.exit(0); }

const DB = 'fatura_test';
let gecen = 0; let kalan = 0;
async function test(ad, fn) {
  try { const not = await fn(); gecen++; console.log(`  PASS  ${ad}${not ? ' · ' + not : ''}`); }
  catch (e) { kalan++; console.error(`  FAIL  ${ad}\n        → ${e.stack}`); }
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
function islem(sunucu, ad, veri, basla) {
  return new Promise((tamam, ret) => {
    const klasor = fs.mkdtempSync(path.join(gecici, 'kopya-'));
    const p = spawn(process.execPath, [path.join(kok, 'tests', 'yardimci', 'pg-islem.mjs'), kok, ad, JSON.stringify(veri), String(basla ?? 0)], {
      env: { ...process.env, SUPABASE_URL: sunucu.url, SUPABASE_KEY: 'anon', SUPABASE_SUNUCU_ANAHTARI: TEST_ANAHTARI, VERI_KLASORU: klasor }, windowsHide: true, cwd: kok,
    });
    let out = ''; let err = '';
    p.stdout.on('data', (x) => { out += x; }); p.stderr.on('data', (x) => { err += x; });
    const sure = setTimeout(() => p.kill(), 90_000);
    p.on('close', () => { clearTimeout(sure); const s = out.trim().split('\n').at(-1); try { tamam(JSON.parse(s)); } catch { ret(new Error('çıktı yok: ' + out.slice(-200) + err.slice(-500))); } });
  });
}
const birlikte = (sunucu, liste) => { const basla = Date.now() + 9000; return Promise.all(liste.map(([ad, veri]) => islem(sunucu, ad, veri, basla))); };
const finansOku = async () => JSON.parse(await psql(DB, `select convert_from(decode(veri_base64, 'base64'), 'UTF8') from public.medya_dosyalari where yol = '_finans/kayitlar.json';`));

const icerik = {
  kanal: 'trendyol', siparisNo: '777', paketNo: '777', belgeTuru: 'e-arsiv',
  alici: { tip: 'bireysel', ad: 'Test Alıcı', tckn: '11111111111', adres: 'Test Cad. 1' },
  satirlar: [{ ad: 'Tencere', adet: 1, kdvOrani: 20, dahil: 120000, haric: 100000, kdv: 20000 }],
  toplam: { matrah: 100000, kdv: 20000, genel: 120000 }, aciklama: 'Trendyol sipariş no: 777',
};
const ANAHTAR = 'trendyol:trendyol-777';
const OZET = 'a'.repeat(64);

await kur(DB);
const sunucu = await baslat(DB, 0);
try {
  await test('İki sunucu kopyası aynı taslağı aynı anda onaylar: tek onay sürümü, kayıt kaybolmaz', async () => {
    const girdi = { ozet: OZET, icerik, beklenenDuzeltme: '{}', kaydeden: 'yonetici' };
    const r = await birlikte(sunucu, [['faturaOnay', { anahtar: ANAHTAR, girdi }], ['faturaOnay', { anahtar: ANAHTAR, girdi }], ['faturaOnay', { anahtar: ANAHTAR, girdi }]]);
    assert.deepEqual(r.map((x) => x.tamam), [true, true, true], JSON.stringify(r));
    assert.deepEqual(r.map((x) => x.deger), [1, 1, 1]);
    const f = await finansOku();
    const t = f.faturaTaslaklari.filter((x) => x.anahtar === ANAHTAR);
    assert.equal(t.length, 1);
    assert.equal(t[0].onayGecmisi.length, 1, 'üç tıklama tek onay kaydı');
  });

  await test('Onay ile düzeltme aynı anda: biri kazanır, sonuç tutarlı (düzeltme izlenir; eski düzeltmeyle onay verilmez)', async () => {
    const anahtar = 'trendyol:trendyol-778';
    const r = await birlikte(sunucu, [
      ['faturaDuzelt', { anahtar, girdi: { duzeltme: { adres: 'Yeni Cad. 2' }, degisenler: [{ alan: 'adres', eski: 'Test Cad. 1', yeni: 'Yeni Cad. 2' }], neden: 'Müşteri bildirdi' } }],
      ['faturaOnay', { anahtar, girdi: { ozet: 'b'.repeat(64), icerik: { ...icerik, siparisNo: '778' }, beklenenDuzeltme: '{}' } }],
    ]);
    const f = await finansOku();
    const t = f.faturaTaslaklari.find((x) => x.anahtar === anahtar);
    assert.equal(t.iz.length, 1, 'düzeltme izi korunur');
    if (t.onay) assert.ok(r[1].tamam, 'onay yazıldıysa düzeltmeden önce yazılmıştır');
    else assert.match(r[1].hata, /başka bir sekmede/, 'düzeltme önce yazıldıysa eski içerik onaylanamaz');
    return t.onay ? 'onay önce yazıldı' : 'düzeltme önce yazıldı, onay reddedildi';
  });

  await test('İki sunucu kopyası aynı siparişe aynı anda fatura kaydeder: yalnız biri kaydedilir (mükerrer fatura yok)', async () => {
    const k = (no) => ({ kanal: 'trendyol', kayit: 'trendyol-777', siparisNo: '777', no, tarih: '2026-12-03', alici: 'Test Alıcı', matrah: 100000, kdv: 20000, toplam: 120000 });
    const r = await birlikte(sunucu, [['faturaKaydet', k('GIB2026000000001')], ['faturaKaydet', k('GIB2026000000002')], ['faturaKaydet', k('GIB2026000000001')]]);
    assert.equal(r.filter((x) => x.tamam).length, 1, JSON.stringify(r));
    for (const x of r.filter((y) => !y.tamam)) assert.match(x.hata, /zaten kayıtlı|başka bir siparişte/);
    const f = await finansOku();
    assert.equal(f.faturalar.filter((x) => !x.iptal && x.kayit === 'trendyol-777').length, 1);
    const t = f.faturaTaslaklari.find((x) => x.anahtar === ANAHTAR);
    assert.equal(t.onay.icerik, undefined, 'kesilen faturanın taslak içeriği silindi');
    assert.equal(t.onay.ozet, OZET, 'onay izi kalır');
  });

  await test('Kalıcılık: kayıtlar veritabanında; yeni bir sunucu kopyası (yeniden dağıtım / başka cihaz) aynı onayı ve faturayı görür', async () => {
    const r = await islem(sunucu, 'faturaOnay', { anahtar: ANAHTAR, girdi: { ozet: OZET, icerik, beklenenDuzeltme: '{}' } });
    assert.equal(r.tamam, false);
    assert.match(r.hata, /zaten kayıtlı/, 'yeni kopya kayıtlı faturayı görür, ikinci onay vermez');
    const f = await finansOku();
    assert.ok(f.semaSurumu >= 2);
  });
} finally {
  await sunucu.kapat();
  await psql('postgres', `drop database if exists ${DB} with (force);`).catch(() => undefined);
  fs.rmSync(gecici, { recursive: true, force: true });
}
console.log(`\nSonuç: ${gecen} geçti, ${kalan} başarısız.`);
process.exitCode = kalan ? 1 : 0;
