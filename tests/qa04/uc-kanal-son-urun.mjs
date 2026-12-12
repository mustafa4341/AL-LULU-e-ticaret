/**
 * QA-04 Senaryo F — Son 1–2 ürün aynı anda web, Trendyol ve Hepsiburada'dan satılıyor (gerçek PostgreSQL).
 *
 * Gerçek migration'larla kurulan yerel veritabanında, ayrı süreçlerde (ayrı sunucu kopyaları gibi) aynı anda:
 *   • web havale siparişi (stok ayırır), • Trendyol aktarımı, • Hepsiburada aktarımı.
 * Pazaryeri siparişi reddedilemez (müşteri orada ödemiştir); bu yüzden "fazla satış olmaz" şu demektir:
 *   1) Stok hiçbir zaman eksiye düşmez.
 *   2) Stoktan karşılanan adet ≤ başlangıç stoğu (aynı ürün iki siparişe birden düşülmez).
 *   3) Karşılanamayan her adet görünür: pazaryerinde "fazla satış" (eksik), webde ya sipariş reddi ya da ödeme onayında
 *      "stok kalmadı" müdahalesi. Hiçbir adet sessizce kaybolmaz: karşılanan + işaretlenen = talep.
 *   4) Stok defteri (stok_hareketleri) toplamı güncel stoğa eşit; aynı aktarım tekrar gelirse stok yeniden düşmez.
 * Çalıştırma: node tests/qa04/uc-kanal-son-urun.mjs   (QA_PG_PORT'ta yerel PostgreSQL; yoksa ATLANDI → çalıştırıcı NOT-RUN sayar)
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

for (const k of Object.keys(process.env)) if (/^(SUPABASE|TRENDYOL|HEPSIBURADA|PAYTR|SMTP|CRON|ZAMANLAYICI|PAZARYERI|YONETIM|OTURUM|VERCEL|DIS_SERVIS|ILK_KURULUM)/.test(k)) delete process.env[k];
process.env.TZ = 'Europe/Istanbul';
const kok = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const gecici = fs.mkdtempSync(path.join(os.tmpdir(), 'qa04-ucf-'));
const { psql, baslat, TEST_ANAHTARI } = await import('../yardimci/postgrest-taklit.mjs');
const yedekArac = await import('../../scripts/tam-yedek.mjs');

try { await psql('postgres', 'select 1;'); } catch (e) { console.log('ATLANDI: yerel PostgreSQL yok (' + e.message.slice(0, 80) + ')'); process.exit(0); }

const DB = 'qa04_uc_kanal';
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
function islem(sunucu, ad, veri, { basla, ek = {} } = {}) {
  return new Promise((tamam, ret) => {
    const klasor = fs.mkdtempSync(path.join(gecici, 'kopya-'));
    const p = spawn(process.execPath, [path.join(kok, 'tests', 'yardimci', 'pg-islem.mjs'), kok, ad, JSON.stringify(veri), String(basla ?? 0)], {
      env: { ...process.env, SUPABASE_URL: sunucu.url, SUPABASE_KEY: 'anon', SUPABASE_SUNUCU_ANAHTARI: TEST_ANAHTARI, VERI_KLASORU: klasor, ...ek }, windowsHide: true, cwd: kok,
    });
    let out = ''; let err = '';
    p.stdout.on('data', (x) => { out += x; }); p.stderr.on('data', (x) => { err += x; });
    const sure = setTimeout(() => p.kill(), 120_000);
    p.on('close', () => { clearTimeout(sure); const s = out.trim().split('\n').at(-1); try { tamam(JSON.parse(s)); } catch { ret(new Error('çıktı yok: ' + out.slice(-200) + err.slice(-500))); } });
  });
}
/** Aynı anda başlat; üçüncü öğe (ms) o işlemi ortak başlangıçtan sonra geciktirir (sıra denemeleri için) */
const birlikte = (sunucu, liste) => { const basla = Date.now() + 10_000; return Promise.all(liste.map(([ad, veri, gecikme = 0]) => islem(sunucu, ad, veri, { basla: basla + gecikme }))); };
const stokOku = async (id) => Number(await psql(DB, `select stok from public.urunler where id = '${id}';`));
const stokYaz = (id, n) => psql(DB, `update public.urunler set stok = ${n} where id = '${id}';`);

let sayac = 100;
const webSiparis = (urunId) => {
  const no = `AL261204-${sayac++}`; const t = new Date().toISOString();
  return {
    no, token: 'b'.repeat(32), tarih: t, durum: 'odeme-bekliyor',
    musteri: { ad: 'Test', soyad: 'Kişi', tel: '0501' + String(sayac).padStart(7, '0') }, teslimat: { il: 'Ankara', ilce: 'Çankaya', adres: 'Test Mahallesi No 1' }, fatura: { tip: 'bireysel' },
    kalemler: [{ tip: 'urun', id: urunId, ad: 'Test ürünü', sku: 'S', icerik: '', parcalar: [{ urunId, adet: 1 }], adet: 1, birimFiyat: 1000, indirim: 0, toplam: 1000 }],
    urunlerToplami: 1000, setIndirimi: 0, sepetIndirimi: 0, kampanyaIndirimi: 0, kargo: 0, toplam: 1000, stokDusuldu: false,
    rezervasyonBitis: Date.now() + 3600_000, gecmis: [{ tarih: t, durum: 'odeme-bekliyor' }],
  };
};
const belge = (no) => ({ no, surum: 'test', onayTarihi: new Date().toISOString(), ip: '127.0.0.1', onBilgilendirme: 'x', mesafeliSatis: 'y' });
const TY_KOD = 'QA-TY-SON'; const HB_KOD = 'QA-HB-SON';
const tySiparis = (n, adet = 1) => ({
  kanal: 'trendyol', anahtar: String(900000 + n), siparisNo: String(800000 + n), paketNo: String(900000 + n), tarih: new Date().toISOString(), hamDurum: 'Created',
  kalemler: [{ satirId: 'ty' + n, barkod: TY_KOD, ad: 'Son ürün (TY)', adet, tutar: 100000 * adet, hamDurum: 'Created', kdvOrani: 20 }],
});
const hbSiparis = (n, adet = 1) => ({
  kanal: 'hepsiburada', anahtar: String(700000 + n), siparisNo: String(700000 + n), tarih: new Date().toISOString(), hamDurum: 'Open',
  kalemler: [{ satirId: 'hb' + n, stokKodu: HB_KOD, ad: 'Son ürün (HB)', adet, tutar: 100000 * adet, hamDurum: 'Open', kdvOrani: 20 }],
});
/** Pazaryeri kayıtlarında bu ürün için düşülen ve eksik (fazla satış) adetleri */
async function pyOzet(urunId, idler) {
  const satirlar = JSON.parse(await psql(DB, `select coalesce(jsonb_agg(veri), '[]') from public.pazaryeri_siparisleri where id = any(array[${idler.map((x) => `'${x}'`).join(',')}]::text[]);`));
  let dusulen = 0; let eksik = 0;
  for (const s of satirlar) for (const k of s.kalemler) if (k.urunId === urunId) { dusulen += k.dusulen; eksik += k.eksik; }
  return { kayit: satirlar.length, dusulen, eksik };
}
async function defterTutarli(urunId) {
  return await psql(DB, `select coalesce(sum(degisim), 0) = (select stok from public.urunler where id = '${urunId}') from public.stok_hareketleri where urun_id = '${urunId}';`) === 't';
}

await kur(DB);
const sunucu = await baslat(DB, 0);
try {
  // Katalog: açık ilk kurulum (yerel varsayılan mağaza verisi)
  const kaynak = path.join(gecici, 'ilk'); fs.mkdirSync(kaynak, { recursive: true });
  fs.copyFileSync(path.join(kok, 'veri', 'magaza.json'), path.join(kaynak, 'magaza.json'));
  await islem(sunucu, 'stok', { id: 'yok', fark: 0 }, { ek: { VERI_KLASORU: kaynak, ILK_KURULUM: '1' } });
  const urun = await psql(DB, `select id from public.urunler where durum = 'yayinda' order by id limit 1;`);
  assert.ok(urun, 'test ürünü');
  // Stok defteri başlangıcı: ürünün bugünkü stoğu defterde bir "açılış" hareketiyle başlasın (defter = stok kontrolü için)
  await stokYaz(urun, 0);
  await psql(DB, `delete from public.stok_hareketleri where urun_id = '${urun}';`);
  const ayar = await islem(sunucu, 'pyAyar', { kanallar: {
    trendyol: { baslangic: '2026-01-01T00:00:00.000Z', urunler: { [urun]: TY_KOD } },
    hepsiburada: { baslangic: '2026-01-01T00:00:00.000Z', urunler: { [urun]: HB_KOD } },
  } });
  assert.equal(ayar.tamam, true, JSON.stringify(ayar));
  const stokAyarla = async (n) => {
    const r = await islem(sunucu, 'stok', { id: urun, fark: n - await stokOku(urun) });
    assert.equal(r.tamam, true, JSON.stringify(r));
    assert.equal(await stokOku(urun), n);
  };

  let tur = 0;
  /** Bir tur: stok = n; web + TY + HB aynı anda; web siparişi kabul edildiyse sonra ödemesi onaylanır */
  async function tur3(n, { pazaryeriOnce = false } = {}) {
    tur++;
    await psql(DB, `update public.siparisler set rezervasyon_bitis = 0 where durum = 'odeme-bekliyor';`); // önceki turun rezervasyonu düşsün
    await stokAyarla(n);
    const w = webSiparis(urun); const t = tySiparis(tur); const h = hbSiparis(tur);
    const web = { siparis: w, belge: belge(w.no) };
    const aktarmalar = [
      ['pyAktar', { kanal: 'trendyol', siparisler: [t] }],
      ['pyAktar', { kanal: 'hepsiburada', siparisler: [h] }],
    ];
    let rw, rt, rh;
    if (pazaryeriOnce) {
      // Süreye bakarak işlem sırasını tahmin etme. İki aktarım yarışır, web
      // isteği ancak son ürünün stoktan düştüğü doğrulandığında başlar.
      [rt, rh] = await birlikte(sunucu, aktarmalar);
      assert.equal(await stokOku(urun), 0, 'web talebinden önce stok tükenmeli');
      rw = await islem(sunucu, 'havale', web);
    } else {
      [rw, rt, rh] = await birlikte(sunucu, [['havale', web], ...aktarmalar]);
    }
    assert.equal(rt.tamam, true, 'Trendyol aktarımı reddedilmez: ' + JSON.stringify(rt));
    assert.equal(rh.tamam, true, 'Hepsiburada aktarımı reddedilmez: ' + JSON.stringify(rh));
    assert.ok(rw.tamam || rw.tur === 'StokYetersiz', 'web ya kabul ya stok yetersiz: ' + JSON.stringify(rw));
    let webKarsilanan = 0; let webIsaretli = rw.tamam ? 0 : 1;
    if (rw.tamam) {
      const o = await islem(sunucu, 'durum', { no: w.no, eylem: 'durum', durum: 'odendi', odemeOnay: true, origin: 'http://127.0.0.1' });
      assert.equal(o.tamam, true, JSON.stringify(o));
      const dusuldu = await psql(DB, `select stok_dusuldu from public.siparisler where no = '${w.no}';`) === 't';
      if (dusuldu) webKarsilanan = 1; else { assert.match(o.deger, /stok kalmadığı/); webIsaretli = 1; }
    }
    const py = await pyOzet(urun, [`trendyol-${t.anahtar}`, `hepsiburada-${h.anahtar}`]);
    const son = await stokOku(urun);
    assert.equal(py.kayit, 2, 'iki pazaryeri siparişi de kayıtlı');
    assert.ok(son >= 0, `stok eksiye düştü: ${son}`);
    const karsilanan = py.dusulen + webKarsilanan;
    assert.ok(karsilanan <= n, `stoktan karşılanan ${karsilanan} > başlangıç ${n} (çift düşüm)`);
    assert.equal(son, n - karsilanan, 'son stok = başlangıç − karşılanan');
    assert.equal(karsilanan + py.eksik + webIsaretli, 3, `talep 3 = karşılanan ${karsilanan} + pazaryeri fazla satış ${py.eksik} + web işaretli ${webIsaretli}`);
    assert.equal(karsilanan, Math.min(n, 3), 'stok varken satış boşa reddedilmez');
    assert.ok(await defterTutarli(urun), 'stok defteri toplamı güncel stoğa eşit');
    return { rw, py, webKarsilanan, webIsaretli, son };
  }

  await test('F1 Stok 1: web + Trendyol + Hepsiburada aynı anda (3 tur) — tek adet tek siparişe düşer, diğer ikisi işaretlenir', async () => {
    const notlar = [];
    for (let i = 0; i < 3; i++) {
      const r = await tur3(1);
      notlar.push(`tur${tur}: web ${r.rw.tamam ? (r.webKarsilanan ? 'karşılandı' : 'ödemede stok yok') : 'reddedildi'}, py düşülen ${r.py.dusulen} / fazla satış ${r.py.eksik}`);
    }
    return notlar.join(' | ');
  });
  await test('F2 Stok 2: üç kanal aynı anda (2 tur) — iki adet iki siparişe, üçüncü işaretli; stok 0, eksiye düşmez', async () => {
    const notlar = [];
    for (let i = 0; i < 2; i++) {
      const r = await tur3(2);
      notlar.push(`tur${tur}: web ${r.rw.tamam ? (r.webKarsilanan ? 'karşılandı' : 'ödemede stok yok') : 'reddedildi'}, py ${r.py.dusulen}/${r.py.eksik}`);
    }
    return notlar.join(' | ');
  });
  await test('F2b Pazaryeri son ürünü stoktan düştükten sonra web siparişi reddedilir', async () => {
    const r = await tur3(1, { pazaryeriOnce: true });
    assert.equal(r.rw.tamam, false, 'stok pazaryerine gittikten sonra web siparişi açılmamalı: ' + JSON.stringify(r.rw));
    assert.equal(r.py.dusulen, 1);
    assert.equal(r.py.eksik, 1);
    return `web ${r.rw.tur}, py düşülen ${r.py.dusulen} / fazla satış ${r.py.eksik}`;
  });
  await test('F3 Aynı aktarım iki kanaldan aynı anda tekrar gelir (bildirim + 5 dk kontrolü): stok yeniden düşmez, kayıt çoğalmaz', async () => {
    await stokAyarla(3);
    tur++;
    const t = tySiparis(tur); const h = hbSiparis(tur);
    const r = await birlikte(sunucu, [
      ['pyAktar', { kanal: 'trendyol', siparisler: [t] }], ['pyAktar', { kanal: 'trendyol', siparisler: [t] }],
      ['pyAktar', { kanal: 'hepsiburada', siparisler: [h] }], ['pyAktar', { kanal: 'hepsiburada', siparisler: [h] }],
    ]);
    assert.deepEqual(r.map((x) => x.tamam), [true, true, true, true], JSON.stringify(r));
    assert.equal(await stokOku(urun), 1, 'iki sipariş × 1 adet: 3 → 1');
    const py = await pyOzet(urun, [`trendyol-${t.anahtar}`, `hepsiburada-${h.anahtar}`]);
    assert.deepEqual(py, { kayit: 2, dusulen: 2, eksik: 0 });
    assert.ok(await defterTutarli(urun));
    return `yeni kayıt sayıları ${r.map((x) => x.deger.yeni).join('/')}`;
  });
  await test('F4 Stok 1, iki pazaryerinden 2’şer adet + web aynı anda: toplam talep 5, karşılanan 1, fazla satış adet adet görünür', async () => {
    await psql(DB, `update public.siparisler set rezervasyon_bitis = 0 where durum = 'odeme-bekliyor';`);
    await stokAyarla(1);
    tur++;
    const w = webSiparis(urun); const t = tySiparis(tur, 2); const h = hbSiparis(tur, 2);
    const [rw] = await birlikte(sunucu, [['havale', { siparis: w, belge: belge(w.no) }], ['pyAktar', { kanal: 'trendyol', siparisler: [t] }], ['pyAktar', { kanal: 'hepsiburada', siparisler: [h] }]]);
    let web = 0; let webIsaretli = rw.tamam ? 0 : 1;
    if (rw.tamam) {
      const o = await islem(sunucu, 'durum', { no: w.no, eylem: 'durum', durum: 'odendi', odemeOnay: true, origin: 'http://127.0.0.1' });
      if (await psql(DB, `select stok_dusuldu from public.siparisler where no = '${w.no}';`) === 't') web = 1; else { webIsaretli = 1; assert.match(o.deger, /stok kalmadığı/); }
    }
    const py = await pyOzet(urun, [`trendyol-${t.anahtar}`, `hepsiburada-${h.anahtar}`]);
    assert.equal(py.dusulen + web, 1);
    assert.equal(py.dusulen + web + py.eksik + webIsaretli, 5);
    assert.equal(await stokOku(urun), 0);
    assert.ok(await defterTutarli(urun));
    return `py düşülen ${py.dusulen}, fazla satış ${py.eksik}, web ${web ? 'karşılandı' : 'işaretli'}`;
  });
} finally {
  await sunucu.kapat();
  await psql('postgres', `drop database if exists ${DB} with (force);`).catch(() => undefined);
  fs.rmSync(gecici, { recursive: true, force: true });
}
console.log(`\nuc-kanal-son-urun: ${gecen} geçti, ${kalan} kaldı`);
process.exit(kalan ? 1 : 0);
