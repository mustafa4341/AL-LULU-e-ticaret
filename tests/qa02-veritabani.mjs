/**
 * AL LULU HOME — QA-02 veritabanı, eşzamanlılık ve yedek/geri yükleme testleri (R08–R12, R16–R18, R21–R26).
 * Gerçek PostgreSQL üzerinde, gerçek migration dosyaları ve gerçek uygulama fonksiyonlarıyla çalışır; yalnız 127.0.0.1'e bağlanır.
 * Gerekli: çalışan yerel bir PostgreSQL. QA_PG_PORT / QA_PG_KULLANICI / QA_PSQL ile yapılandırılır; erişilemezse testler ATLANIR.
 * İsteğe bağlı: QA_ESKI_KOK = eski uygulama sürümünün klasörü (R16 eski yazıcı testi).
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

for (const k of Object.keys(process.env)) if (/^(SUPABASE|TRENDYOL|HEPSIBURADA|PAYTR|SMTP|CRON|ZAMANLAYICI|PAZARYERI|YONETIM|OTURUM|VERCEL|DIS_SERVIS|ILK_KURULUM)/.test(k)) delete process.env[k];
process.env.TZ = 'Europe/Istanbul';
const kok = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gecici = fs.mkdtempSync(path.join(os.tmpdir(), 'qa02-db-'));
const { psql, baslat, TEST_ANAHTARI } = await import('./yardimci/postgrest-taklit.mjs');
const yedekArac = await import('../scripts/tam-yedek.mjs');
const PSQL = process.env.QA_PSQL ?? 'C:/Program Files/PostgreSQL/18/bin/psql.exe';
const baglanti = (db) => ({ db, host: '127.0.0.1', port: process.env.QA_PG_PORT ?? '55439', kullanici: process.env.QA_PG_KULLANICI ?? 'qa', psql: PSQL });

try { await psql('postgres', 'select 1;'); } catch (e) { console.log('ATLANDI: yerel PostgreSQL yok (' + e.message.slice(0, 80) + ')'); process.exit(0); }

const DB = 'qa02_test';
const GERI = 'qa02_test_geri';
const ESKI = 'qa02_test_eski';
let gecen = 0; let kalan = 0; const sonuclar = [];
async function test(ad, fn) {
  const bas = Date.now();
  try { const not = await fn(); gecen++; sonuclar.push({ ad, sonuc: 'PASS', ms: Date.now() - bas, not }); console.log(`  PASS  ${ad}${not ? ' · ' + not : ''}`); }
  catch (e) { kalan++; sonuclar.push({ ad, sonuc: 'FAIL', hata: e.message }); console.error(`  FAIL  ${ad}\n        → ${e.stack}`); }
}
async function kur(db, son = '99999999999999') {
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
    if (g.surum > son || g.surum === '20261121160000') continue;
    await psql(db, 'begin;\n' + fs.readFileSync(path.join(kok, 'supabase', 'migrations', g.ad), 'utf8') + '\ncommit;');
  }
}
/** Ayrı süreçte uygulama işlemi (ayrı sunucu kopyası gibi) */
function islem(sunucu, ad, veri, { basla, kokKlasor = kok, ek = {} } = {}) {
  return new Promise((tamam, ret) => {
    const klasor = fs.mkdtempSync(path.join(gecici, 'kopya-'));
    const p = spawn(process.execPath, [path.join(kok, 'tests', 'yardimci', 'pg-islem.mjs'), kokKlasor, ad, JSON.stringify(veri), String(basla ?? 0)], {
      env: { ...process.env, SUPABASE_URL: sunucu.url, SUPABASE_KEY: 'anon', SUPABASE_SUNUCU_ANAHTARI: TEST_ANAHTARI, VERI_KLASORU: klasor, ...ek }, windowsHide: true, cwd: kokKlasor,
    });
    let out = ''; let err = '';
    p.stdout.on('data', (x) => { out += x; }); p.stderr.on('data', (x) => { err += x; });
    const sure = setTimeout(() => p.kill(), 90_000);
    p.on('close', () => { clearTimeout(sure); const s = out.trim().split('\n').at(-1); try { tamam(JSON.parse(s)); } catch { ret(new Error('çıktı yok: ' + out.slice(-200) + err.slice(-500))); } });
  });
}
const birlikte = (sunucu, liste, secenek) => { const basla = Date.now() + 9000; return Promise.all(liste.map(([ad, veri]) => islem(sunucu, ad, veri, { basla, ...secenek }))); };
const finansOku = async (db) => JSON.parse(await psql(db, `select convert_from(decode(veri_base64, 'base64'), 'UTF8') from public.medya_dosyalari where yol = '_finans/kayitlar.json';`));
const stokOku = async (db, id) => Number(await psql(db, `select stok from public.urunler where id = '${id}';`));
const stokYaz = (db, id, n) => psql(db, `update public.urunler set stok = ${n} where id = '${id}';`);
const ref = () => 'AL' + randomUUID().replaceAll('-', '');
let sayac = 1000;
const siparis = (urunId, x = {}) => {
  const no = `AL261202-${sayac++}`;
  const t = new Date().toISOString();
  return {
    no, token: 'a'.repeat(32), tarih: t, durum: 'odeme-bekliyor',
    musteri: { ad: 'Test', soyad: 'Kişi', tel: '0500' + String(sayac).padStart(7, '0') }, teslimat: { il: 'Ankara', ilce: 'Çankaya', adres: 'Test Mahallesi No 1' }, fatura: { tip: 'bireysel' },
    kalemler: [{ tip: 'urun', id: urunId, ad: 'Test ürünü', sku: 'S', icerik: '', parcalar: [{ urunId, adet: 1 }], adet: 1, birimFiyat: 1000, indirim: 0, toplam: 1000 }],
    urunlerToplami: 1000, setIndirimi: 0, sepetIndirimi: 0, kampanyaIndirimi: 0, kargo: 0, toplam: 1000, stokDusuldu: false,
    rezervasyonBitis: Date.now() + 3600_000, gecmis: [{ tarih: t, durum: 'odeme-bekliyor' }], ...x,
  };
};
const belge = (no) => ({ no, surum: 'test', onayTarihi: new Date().toISOString(), ip: '127.0.0.1', onBilgilendirme: 'x', mesafeliSatis: 'y' });
const kartli = (urunId, r, x = {}) => siparis(urunId, { rezervasyonBitis: undefined, paytr: { ref: r, test: false, sonuc: 'bekliyor', beklemeBitis: Date.now() + 600_000 }, ...x });
const bildirim = (r) => ({ ref: r, basarili: true, kurus: 100000, test: false, siparisTutari: '100000', tur: 'card', paraBirimi: 'TL' });

await kur(DB);
const sunucu = await baslat(DB, 0);
try {
  /* -------- İlk kurulum / R21 -------- */
  const kaynak = path.join(gecici, 'ilk');
  fs.mkdirSync(kaynak, { recursive: true });
  fs.copyFileSync(path.join(kok, 'veri', 'magaza.json'), path.join(kaynak, 'magaza.json'));
  await test('R21 Boş dönen veritabanı eski yerel katalogla kendiliğinden kurulmaz; ilk kurulum yalnız ILK_KURULUM=1 ile', async () => {
    const r = await islem(sunucu, 'stok', { id: 'yok', fark: 0 }, { ek: { VERI_KLASORU: kaynak } });
    assert.equal(r.tamam, false);
    assert.equal(Number(await psql(DB, 'select count(*) from public.urunler;')), 0, 'yerel dosya veritabanına yazılmamalı');
    await islem(sunucu, 'stok', { id: 'yok', fark: 0 }, { ek: { VERI_KLASORU: kaynak, ILK_KURULUM: '1' } });
    assert.ok(Number(await psql(DB, 'select count(*) from public.urunler;')) > 0, 'açık kurulumda katalog yüklenir');
  });
  const urun = await psql(DB, `select id from public.urunler where durum = 'yayinda' order by id limit 1;`);
  assert.ok(urun, 'test ürünü');

  /* -------- Finans -------- */
  await test('R18 İki sunucu kopyası aynı anda gider yazar: ikisi de korunur (gerçek PostgreSQL)', async () => {
    await islem(sunucu, 'gider', { id: randomUUID(), not: 'ilk', tutar: 100 });
    const r = await birlikte(sunucu, [['gider', { id: randomUUID(), not: 'A', tutar: 1100 }], ['gider', { id: randomUUID(), not: 'B', tutar: 2200 }], ['gider', { id: randomUUID(), not: 'C', tutar: 3300 }]]);
    assert.deepEqual(r.map((x) => x.tamam), [true, true, true], JSON.stringify(r));
    const f = await finansOku(DB);
    assert.deepEqual(f.giderler.map((x) => x.not).sort(), ['A', 'B', 'C', 'ilk']);
    assert.equal(f.giderler.reduce((t, x) => t + x.tutar, 0), 6700);
    assert.ok(f.semaSurumu >= 2);
    return 'çakışma sayısı ' + sunucu.sayac.hata.filter((x) => /medya_kosullu_yaz PT409/.test(x)).length;
  });
  await test('R16 Eski yazıcı (sürüm damgası olmayan kayıt) yeni finans kaydını ezemez; silemez; bozuk yazamaz', async () => {
    const once = await psql(DB, `select md5(veri_base64) from public.medya_dosyalari where yol = '_finans/kayitlar.json';`);
    const b64 = (v) => Buffer.from(v).toString('base64');
    const eski = b64(JSON.stringify({ belgeler: [], giderler: [], trendyol: [], olaylar: [] }));
    const dene = async (sql) => { try { await psql(DB, sql); return 'OK'; } catch (e) { return e.kod; } };
    const yol = `yol = '_finans/kayitlar.json'`;
    assert.equal(await dene(`update public.medya_dosyalari set veri_base64 = '${eski}', boyut = ${Buffer.from(eski, 'base64').length} where ${yol};`), 'PT426');
    assert.equal(await dene(`set role service_role; select public.medya_kosullu_yaz('_finans/kayitlar.json', 'application/json', '${eski}', ${Buffer.from(eski, 'base64').length}, (select md5(veri_base64) from public.medya_dosyalari where ${yol}));`), 'PT426');
    assert.equal(await dene(`update public.medya_dosyalari set veri_base64 = '${b64('{bozuk')}' where ${yol};`), 'PT422');
    assert.equal(await dene(`update public.medya_dosyalari set aktif = false where ${yol};`), 'PT409');
    assert.equal(await dene(`delete from public.medya_dosyalari where ${yol};`), 'PT409');
    assert.equal(await psql(DB, `select md5(veri_base64) from public.medya_dosyalari where ${yol};`), once, 'kayıt değişmemeli');
  });
  if (process.env.QA_ESKI_KOK) {
    await test('R16/E30 GERÇEK eski sürüm kodu (yayındaki commit) yeni veritabanında finans yazamaz; veri aynen kalır', async () => {
      const once = await finansOku(DB);
      const r = await islem(sunucu, 'gider', { id: randomUUID(), not: 'ESKI', tutar: 999 }, { kokKlasor: process.env.QA_ESKI_KOK });
      assert.equal(r.tamam, false, 'eski kod yazamamalı');
      const sonra = await finansOku(DB);
      assert.deepEqual(sonra, once);
      const yeni = await islem(sunucu, 'gider', { id: randomUUID(), not: 'YENI', tutar: 1 });
      assert.equal(yeni.tamam, true, 'güncel sürüm yazmaya devam eder');
      return 'eski kodun aldığı yanıt: ' + r.hata.slice(0, 60);
    });
  }

  /* -------- Havale -------- */
  await test('R08 Son bir ürün için iki eşzamanlı havale siparişi: yalnız biri rezerve eder', async () => {
    await stokYaz(DB, urun, 1);
    const a = siparis(urun); const b = siparis(urun);
    const r = await birlikte(sunucu, [['havale', { siparis: a, belge: belge(a.no) }], ['havale', { siparis: b, belge: belge(b.no) }]]);
    assert.equal(r.filter((x) => x.tamam).length, 1, JSON.stringify(r));
    assert.equal(r.find((x) => !x.tamam).tur, 'StokYetersiz');
    assert.equal(Number(await psql(DB, `select count(*) from public.sozlesmeler where no in ('${a.no}', '${b.no}');`)), 1, 'reddedilen siparişin sözleşmesi kalmaz');
    assert.equal(await stokOku(DB, urun), 1, 'rezervasyon fiziksel stoğu düşürmez');
    const kart = kartli(urun, ref());
    const k = await islem(sunucu, 'havale', { siparis: kart, belge: belge(kart.no) });
    assert.equal(k.tamam, false, 'rezerve ürüne kartlı sipariş de açılamaz');
  });
  await test('R09 Rezervasyon süresi dolunca ürün yeniden satılır; süresiz havale siparişi reddedilir; telefon sınırı çalışır', async () => {
    await psql(DB, `update public.siparisler set rezervasyon_bitis = (extract(epoch from now()) * 1000)::bigint - 60000 where durum = 'odeme-bekliyor' and paytr is null;`);
    const yeni = siparis(urun);
    assert.equal((await islem(sunucu, 'havale', { siparis: yeni, belge: belge(yeni.no) })).tamam, true);
    const ayniTel = siparis(urun, { musteri: yeni.musteri });
    await stokYaz(DB, urun, 5);
    const r = await islem(sunucu, 'havale', { siparis: ayniTel, belge: belge(ayniTel.no) });
    assert.equal(r.tur, 'HavaleSiniri', JSON.stringify(r));
    const suresiz = siparis(urun); delete suresiz.rezervasyonBitis;
    assert.equal((await islem(sunucu, 'havale', { siparis: suresiz, belge: belge(suresiz.no) })).tamam, false);
  });
  await test('R10 Süresi bitmiş havaleye ödeme gelir: stok varsa ayrılır; yoksa ödeme kaydolur, stok müdahalesi açılır, sonra tamamlanır', async () => {
    await psql(DB, `update public.siparisler set rezervasyon_bitis = (extract(epoch from now()) * 1000)::bigint - 60000 where durum = 'odeme-bekliyor' and paytr is null;`);
    await stokYaz(DB, urun, 0);
    const no = await psql(DB, `select no from public.siparisler where durum = 'odeme-bekliyor' and paytr is null order by no limit 1;`);
    const r = await islem(sunucu, 'durum', { no, eylem: 'durum', durum: 'odendi', odemeOnay: true, origin: 'http://127.0.0.1' });
    assert.equal(r.tamam, true, JSON.stringify(r));
    assert.match(r.deger, /stok kalmadığı/);
    assert.equal(await psql(DB, `select durum || '/' || stok_dusuldu from public.siparisler where no = '${no}';`), 'odendi/false');
    assert.equal(await stokOku(DB, urun), 0, 'stok eksiye düşmez');
    await stokYaz(DB, urun, 2);
    const t = await islem(sunucu, 'durum', { no, eylem: 'stok-tamamla', origin: 'http://127.0.0.1' });
    assert.equal(t.tamam, true, JSON.stringify(t));
    assert.equal(await stokOku(DB, urun), 1);
    const tekrar = await islem(sunucu, 'durum', { no, eylem: 'stok-tamamla', origin: 'http://127.0.0.1' });
    assert.equal(tekrar.tamam, false, 'ikinci kez düşmez');
    assert.equal(await stokOku(DB, urun), 1);
    // Rezervasyonu süren ve stoğu olan havale onayı normal düşer
    const s = siparis(urun);
    await islem(sunucu, 'havale', { siparis: s, belge: belge(s.no) });
    assert.equal((await islem(sunucu, 'durum', { no: s.no, eylem: 'durum', durum: 'odendi', odemeOnay: true, origin: 'http://127.0.0.1' })).tamam, true);
    assert.equal(await stokOku(DB, urun), 0);
  });

  /* -------- PayTR -------- */
  await test('R11 PayTR: aynı bildirim 4 sunucu kopyasında aynı anda + sonradan gelir; stok bir kez düşer', async () => {
    await stokYaz(DB, urun, 5);
    const r = ref(); const s = kartli(urun, r);
    assert.equal((await islem(sunucu, 'havale', { siparis: s, belge: belge(s.no) })).tamam, true);
    const sonuc = await birlikte(sunucu, Array.from({ length: 4 }, () => ['paytr', bildirim(r)]));
    assert.equal(await stokOku(DB, urun), 4, JSON.stringify(sonuc));
    const tekrar = await islem(sunucu, 'paytr', bildirim(r));
    assert.equal(tekrar.deger, 'tekrar');
    assert.equal(await stokOku(DB, urun), 4);
    assert.equal(Number(await psql(DB, `select count(*) from public.stok_islem_defteri where anahtar = '${r}';`)), 1);
    // Aylar sonra: sipariş "bekliyor"a geri döndürülse bile anahtar kalıcıdır; stok yine düşmez
    await psql(DB, `update public.siparisler set durum = 'odeme-bekliyor', stok_dusuldu = false, paytr = jsonb_set(paytr, '{sonuc}', '"bekliyor"') where no = '${s.no}';`);
    await islem(sunucu, 'paytr', bildirim(r));
    assert.equal(await stokOku(DB, urun), 4, 'eski bildirim stoğu yeniden düşüremez');
    const sil = await psql(DB, `set role anon; delete from public.stok_islem_defteri;`).then(() => 'OK', (e) => e.kod);
    assert.equal(sil, '42501', 'anahtarlar silinemez');
  });
  await test('R12 10.000 ödeme geçmişi vitrin ayarlarını büyütmez', async () => {
    const once = Number(await psql(DB, `set role service_role; select length(public.magaza_oku()::text);`));
    await psql(DB, `insert into public.stok_islem_defteri (anahtar) select 'ALgecmis' || lpad(g::text, 26, '0') from generate_series(1, 10000) g;`);
    const sonra = Number(await psql(DB, `set role service_role; select length(public.magaza_oku()::text);`));
    assert.equal(sonra, once);
    assert.equal(Number(await psql(DB, `select jsonb_array_length(paytr_stok_islemleri) from public.site_ayarlari where id = 1;`)), 0);
    return `magaza_oku ${once} bayt, önce ve sonra aynı`;
  });
  await test('Atomiklik: stok düşümü reddedilirse sipariş de yazılmaz (tek işlem)', async () => {
    const once = await psql(DB, `select md5(string_agg(t::text, '' order by no)) from public.siparisler t;`);
    const m = JSON.parse(await psql(DB, `set role service_role; select public.magaza_oku();`));
    const s = JSON.parse(await psql(DB, `set role service_role; select public.siparisleri_oku() -> 0;`));
    m.urunler[0].stok += 1;
    const sonuc = await psql(DB, `set role service_role; select public.panel_siparis_kaydet($j$${JSON.stringify({ ...s, yoneticiNotu: 'yarim' })}$j$::jsonb, $j$${JSON.stringify({ ...s, durum: 'iptal' })}$j$::jsonb, $j$${JSON.stringify(m)}$j$::jsonb, ${m.surum});`).then(() => 'OK', (e) => e.kod);
    assert.equal(sonuc, 'PT409');
    assert.equal(await psql(DB, `select md5(string_agg(t::text, '' order by no)) from public.siparisler t;`), once);
    assert.equal(JSON.parse(await psql(DB, `set role service_role; select public.magaza_oku();`)).surum, m.surum, 'stok tarafı da geri alındı');
  });
  await test('QA02-014 Stok hareket izi: kanal, sipariş, işlem, yapan ve ortam yazılır; eski satırlar uydurulmaz', async () => {
    const h = JSON.parse(await psql(DB, `select row_to_json(t) from public.stok_hareketleri t where siparis_id is not null order by id desc limit 1;`));
    assert.equal(h.kanal, 'web');
    assert.match(h.siparis_id, /^AL261202-/);
    assert.equal(h.yapan, 'sistem');
    assert.equal(h.ortam, 'yerel');
    assert.equal(h.degisim, h.sonraki - h.onceki);
    assert.ok(h.olay_id && h.islem_no);
    const defter = await psql(DB, `select sum(degisim) = (select sum(stok) from public.urunler where id = '${urun}') from public.stok_hareketleri where urun_id = '${urun}';`);
    assert.equal(defter, 't', 'hareketlerin toplamı güncel stoğa eşit');
  });
  await test('EK-04 Web kısmi iadesi: aynı form iki kez/eşzamanlı gelirse stok bir kez artar; hasarlı stoğa girmez; tam iade kalanı iade eder', async () => {
    await stokYaz(DB, urun, 10);
    const s = siparis(urun, { kalemler: [{ ...siparis(urun).kalemler[0], adet: 3, toplam: 3000 }], urunlerToplami: 3000, toplam: 3000 });
    assert.equal((await islem(sunucu, 'havale', { siparis: s, belge: belge(s.no) })).tamam, true);
    for (const durum of ['odendi', 'hazirlaniyor', 'kargoda']) {
      const r = await islem(sunucu, 'durum', { no: s.no, eylem: 'durum', durum, odemeOnay: true, kargoFirma: 'Aras Kargo', kargoTakip: '1234567890', origin: 'http://127.0.0.1' });
      assert.equal(r.tamam, true, durum + ' ' + JSON.stringify(r));
    }
    assert.equal(await stokOku(DB, urun), 7);
    const id = randomUUID();
    await birlikte(sunucu, [['iade', { no: s.no, kalem: 0, iadeId: id, adet: 1, karar: 'satilabilir' }], ['iade', { no: s.no, kalem: 0, iadeId: id, adet: 1, karar: 'satilabilir' }]]);
    assert.equal(await stokOku(DB, urun), 8, 'bir kez arttı');
    const h = await islem(sunucu, 'iade', { no: s.no, kalem: 0, iadeId: randomUUID(), adet: 1, karar: 'hasarli' });
    assert.equal(h.deger, 2);
    assert.equal(await stokOku(DB, urun), 8, 'hasarlı stoğa girmez');
    const fazla = await islem(sunucu, 'iade', { no: s.no, kalem: 0, iadeId: randomUUID(), adet: 2, karar: 'satilabilir' });
    assert.equal(fazla.tamam, false);
    const tam = await islem(sunucu, 'durum', { no: s.no, eylem: 'iade', iadeOnay: true, origin: 'http://127.0.0.1' });
    assert.equal(tam.tamam, true, JSON.stringify(tam));
    assert.equal(await stokOku(DB, urun), 9, 'tam iade yalnız kalan 1 adedi ekler');
  });

  /* -------- Zamanlayıcı -------- */
  await test('R22 Geri yüklenen/test veritabanında zamanlayıcı kapalıdır; adres açıkça ayarlanmadan çağrı yapılmaz', async () => {
    assert.equal(await psql(DB, 'select public.zamanlayici_cagir();'), 'f');
  });

  /* -------- Yedek / geri yükleme -------- */
  await psql(DB, `set session_replication_role = replica; insert into public.medya_dosyalari (yol, icerik_turu, boyut, veri_base64, aktif)
    select '_finans/fatura-buyuk-' || g, 'application/pdf', 1500000, translate(encode(convert_to(repeat('0123456789abcdef', 93750), 'UTF8'), 'base64'), E'\\n', ''), true from generate_series(1, 4) g;
    insert into public.medya_dosyalari (yol, icerik_turu, boyut, veri_base64, aktif) values ('urun/test.webp', 'image/webp', 12, encode('RIFFxxxxWEBP'::bytea, 'base64'), true);`);
  let yedek;
  await test('R23 Tam yedek: 3,5 MB üzerindeki bütün ekler, görseller, defterler ve özetler yedekte', async () => {
    yedek = await yedekArac.yedekle({ url: sunucu.url, anahtar: 'anon', sunucuAnahtari: TEST_ANAHTARI, hedef: path.join(gecici, 'yedek'), gunluk: () => {}, depolama: true });
    const d = yedekArac.dogrula(yedek.klasor);
    assert.deepEqual(d.hatalar, []);
    assert.equal(yedek.manifest.tam, true, JSON.stringify(yedek.manifest.eksikler));
    assert.equal(d.veri.medya_dosyalari.filter((x) => x.yol.startsWith('_finans/fatura-buyuk-')).length, 4);
    assert.ok(yedek.manifest.toplamlar.medyaBayt > 6_000_000);
    assert.ok(d.veri.stok_hareketleri.length > 0 && d.veri.stok_islem_defteri.length > 10000 && d.veri.sozlesmeler.length > 0);
    return `${yedek.manifest.tablolar.length} tablo, ${(yedek.manifest.toplamlar.medyaBayt / 1e6).toFixed(1)} MB ek`;
  });
  await test('Yedek bozulursa geri yükleme reddedilir; canlı hedef, dolu hedef ve onaysız uzak hedef reddedilir', async () => {
    const bozuk = path.join(gecici, 'bozuk');
    fs.cpSync(yedek.klasor, bozuk, { recursive: true });
    fs.appendFileSync(path.join(bozuk, 'tablolar', 'urunler.ndjson.gz'), 'x');
    assert.ok(yedekArac.dogrula(bozuk).hatalar.length);
    await assert.rejects(yedekArac.geriYukle(bozuk, baglanti(GERI), { gunluk: () => {} }), /bozuk/);
    assert.throws(() => yedekArac.hedefDenetle({ db: 'postgres', host: 'db.yrbvywobqnrqqvkndvqj.supabase.co' }), /CANLI/);
    assert.throws(() => yedekArac.hedefDenetle({ db: 'postgres', host: 'aws-0.pooler.supabase.com', kullanici: 'postgres.yrbvywobqnrqqvkndvqj' }), /CANLI/);
    assert.throws(() => yedekArac.hedefDenetle({ db: 'postgres', host: 'db.baska.supabase.co' }), /yeni-proje/);
    await assert.rejects(yedekArac.geriYukle(yedek.klasor, baglanti(DB), { onay: true, gunluk: () => {} }), /boş değil/);
  });
  await test('R24/R25/R26 Boş veritabanına geri yükleme: satır satır aynı, finans/stok toplamı farkı 0, ödeme tekilliği ve görseller korunur, zamanlayıcı kapalı', async () => {
    await psql('postgres', `drop database if exists ${GERI} with (force);`);
    await psql('postgres', `create database ${GERI};`);
    await yedekArac.geriYukle(yedek.klasor, baglanti(GERI), { gunluk: () => {} });
    assert.equal(await psql(GERI, `select count(*) from pg_tables where schemaname = 'public';`), '0', 'prova hiçbir şey kaydetmez');
    await yedekArac.geriYukle(yedek.klasor, baglanti(GERI), { onay: true, gunluk: () => {} });
    const k = await yedekArac.karsilastir(yedek.klasor, baglanti(GERI));
    assert.deepEqual(k.farklar, []);
    assert.equal(await psql(GERI, 'select public.zamanlayici_cagir();'), 'f');
    assert.equal(await psql(GERI, `select encode(decode(veri_base64, 'base64'), 'escape') from public.medya_dosyalari where yol = 'urun/test.webp';`), 'RIFFxxxxWEBP');
    const s2 = await baslat(GERI, 0);
    try {
      const r = await psql(DB, `select paytr->>'ref' from public.siparisler where paytr is not null order by no desc limit 1;`);
      const once = await stokOku(GERI, urun);
      await psql(GERI, `update public.siparisler set durum = 'odeme-bekliyor', stok_dusuldu = false, paytr = jsonb_set(paytr, '{sonuc}', '"bekliyor"') where paytr->>'ref' = '${r}';`);
      await islem(s2, 'paytr', bildirim(r));
      assert.equal(await stokOku(GERI, urun), once, 'R25: geri yüklemeden sonra eski ödeme stoğu yeniden düşüremez');
      const g = await islem(s2, 'gider', { id: randomUUID(), not: 'geri', tutar: 5 });
      assert.equal(g.tamam, true, 'R26: geri yüklenen finans yazılabilir');
      const f1 = await finansOku(DB); const f2 = await finansOku(GERI);
      assert.equal(f2.giderler.reduce((t, x) => t + x.tutar, 0) - 5, f1.giderler.reduce((t, x) => t + x.tutar, 0));
      const yeniSiparis = siparis(urun); await stokYaz(GERI, urun, 3);
      assert.equal((await islem(s2, 'havale', { siparis: yeniSiparis, belge: belge(yeniSiparis.no) })).tamam, true, 'sıra/sayaçlar çalışır');
    } finally { await s2.kapat(); }
    return `${k.tablo} tablo, ${k.satir} satır`;
  });
  await test('R26b Eski şemadan (migration öncesi) yeni şemaya geçişte parasal/stok farkı yok ve anahtarlar taşınır', async () => {
    await kur(ESKI, '20261201999999');
    const s3 = await baslat(ESKI, 0);
    try {
      await islem(s3, 'stok', { id: 'yok', fark: 0 }, { ek: { VERI_KLASORU: kaynak, ILK_KURULUM: '1' } });
      await stokYaz(ESKI, urun, 5);
      // Uygulama, migration uygulanmadan önce de çalışır (kart ödemesi, finans); havale rezervasyonu ise güvenle kapalıdır
      const r = ref(); const k = kartli(urun, r);
      assert.equal((await islem(s3, 'havale', { siparis: k, belge: belge(k.no) })).tamam, true, 'kartlı sipariş');
      assert.equal((await islem(s3, 'paytr', bildirim(r))).deger, 'kaydedildi');
      assert.equal(await stokOku(ESKI, urun), 4);
      assert.equal((await islem(s3, 'paytr', bildirim(r))).deger, 'tekrar');
      assert.equal((await islem(s3, 'gider', { id: randomUUID(), not: 'E', tutar: 4200 })).tamam, true);
      const y = await yedekArac.yedekle({ url: s3.url, anahtar: 'anon', sunucuAnahtari: TEST_ANAHTARI, hedef: path.join(gecici, 'yedek-eski'), gunluk: () => {} });
      assert.equal(y.manifest.semaSon < '20261202', true, 'eski şema tanındı: ' + y.manifest.semaSon);
      const anahtarSayisi = Number(await psql(ESKI, `select jsonb_array_length(paytr_stok_islemleri) from public.site_ayarlari where id = 1;`));
      assert.equal(y.manifest.toplamlar.paytrIslem, anahtarSayisi);
      await psql('postgres', `drop database if exists ${GERI} with (force);`);
      await psql('postgres', `create database ${GERI};`);
      await yedekArac.geriYukle(y.klasor, baglanti(GERI), { onay: true, gunluk: () => {} });
      assert.deepEqual((await yedekArac.karsilastir(y.klasor, baglanti(GERI))).farklar, []);
      assert.equal(await psql(GERI, `select count(*) from public.stok_islem_defteri where anahtar = '${r}';`), '1');
      assert.equal(Number(await psql(GERI, `select count(*) from public.stok_islem_defteri;`)), anahtarSayisi, 'bütün anahtarlar taşındı');
      assert.equal(await psql(GERI, `select (public.sema_surumu() ->> 'surum');`), '20261202105000');
    } finally { await s3.kapat(); }
  });
  await test('Eski sürüm (yayındaki commit) yeni veritabanında sipariş/ödeme/stok işlemlerine devam eder', async () => {
    if (!process.env.QA_ESKI_KOK) return 'atlandı (QA_ESKI_KOK yok)';
    const eski = { kokKlasor: process.env.QA_ESKI_KOK };
    await stokYaz(DB, urun, 5);
    const r = ref(); const k = kartli(urun, r);
    const s = await islem(sunucu, 'havale', { siparis: k, belge: belge(k.no) }, eski);
    assert.equal(s.tamam, true, JSON.stringify(s));
    assert.equal((await islem(sunucu, 'paytr', bildirim(r), eski)).deger, 'kaydedildi');
    assert.equal((await islem(sunucu, 'paytr', bildirim(r), eski)).deger, 'tekrar');
    assert.equal(await stokOku(DB, urun), 4);
    const st = await islem(sunucu, 'stok', { id: urun, fark: 2 }, eski);
    assert.equal(st.deger, 6);
    const hv = siparis(urun); delete hv.rezervasyonBitis;
    const h = await islem(sunucu, 'havale', { siparis: hv, belge: belge(hv.no) }, eski);
    assert.equal(h.tamam, false, 'eski kod rezervasyonsuz havale açamaz (güvenli red)');
    return 'kart + stok çalışıyor, rezervasyonsuz havale reddediliyor';
  });
} finally {
  await sunucu.kapat();
  for (const d of [DB, GERI, ESKI]) await psql('postgres', `drop database if exists ${d} with (force);`).catch(() => undefined);
  fs.rmSync(gecici, { recursive: true, force: true });
}
console.log(`\nSonuç: ${gecen} geçti, ${kalan} başarısız.`);
if (process.env.QA_KANIT) fs.writeFileSync(process.env.QA_KANIT, JSON.stringify({ tarih: new Date().toISOString(), gecen, kalan, ozet: createHash('sha256').update(JSON.stringify(sonuclar)).digest('hex').slice(0, 12), sonuclar }, null, 2));
process.exitCode = kalan ? 1 : 0;
