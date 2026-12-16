/**
 * Tasarım test paneli (13.12.2026) — CANLIDAN YALITILMIŞ, bol sentetik verili yerel kopya.
 *  - Canlı anahtarlar süreçten silinir; .env bulunan klasörde hiç başlamaz; DIS_SERVISLER_KAPALI=1 (kanal, ödeme, e-posta çağrısı yok).
 *  - Geçici PostgreSQL kümesi + PostgREST taklidi: bütün göçler uygulanır, ~200 sentetik sipariş (web, Trendyol, Hepsiburada), gider, alış,
 *    hakediş ve fatura eklenir. Müşteri adları uydurmadır. Süreç kapanınca küme silinir.
 *  - Parola her açılışta rastgeledir, yalnız TASARIM_GIRIS dosyasına yazılır. BU BİR TEST KOPYASIDIR: gerçek parolanızı yazmayın.
 * Çalıştırma: .claude/launch.json → "tasarim-panel" (port 4331). QA_PG_BIN ile PostgreSQL klasörü değiştirilebilir.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CANLI = /^(SUPABASE|TRENDYOL|HEPSIBURADA|PAYTR|SMTP|CRON|ZAMANLAYICI|PAZARYERI|YONETIM|OTURUM|MUHASEBECI|VERCEL|DIS_SERVIS|ILK_KURULUM|GTM|GOOGLE|GA4|SIPARIS_BILDIRIM|EPOSTA)/;
for (const k of Object.keys(process.env)) if (CANLI.test(k)) delete process.env[k];
const KOK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const envDosyasi = fs.readdirSync(KOK).find((x) => ['.env', '.env.local', '.env.development', '.env.development.local'].includes(x));
if (envDosyasi) { console.error(`[tasarim] DURDURULDU: ${envDosyasi} var (canlı anahtar olabilir). Yalnız .env'siz çalışma kopyasında açılır.`); process.exit(1); }

const VERI = fs.mkdtempSync(path.join(os.tmpdir(), 'tasarim-veri-'));
const PG = fs.mkdtempSync(path.join(os.tmpdir(), 'tasarim-pg-'));
const GIRIS = process.env.TASARIM_GIRIS ?? path.join(os.tmpdir(), 'tasarim-giris.txt');
const PAROLA = crypto.randomBytes(18).toString('base64url');
fs.writeFileSync(GIRIS, PAROLA);
Object.assign(process.env, { VERI_KLASORU: VERI, TZ: 'Europe/Istanbul', DIS_SERVISLER_KAPALI: '1', YONETIM_PAROLA: PAROLA, OTURUM_GIZLI: crypto.randomBytes(48).toString('base64url') });
fs.copyFileSync(path.join(KOK, 'veri/magaza.json'), path.join(VERI, 'magaza.json'));

const acik = (port) => new Promise((r) => { const s = net.connect({ host: '127.0.0.1', port }, () => { s.end(); r(true); }); s.on('error', () => r(false)); });
const bosPort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const bin = process.env.QA_PG_BIN ?? 'C:/Program Files/PostgreSQL/18/bin';
const exe = (ad) => path.join(bin, process.platform === 'win32' ? ad + '.exe' : ad);
const init = spawnSync(exe('initdb'), ['-D', PG, '-U', 'qa', '-A', 'trust', '-E', 'UTF8', '--locale=C'], { encoding: 'utf8' });
if (init.status !== 0) { console.error('[tasarim] initdb: ' + init.stderr); process.exit(1); }
const pgPort = await bosPort();
// Yalnız süreyi tut. Sorgu metni ve parametreler rapora girmez.
const olcum = process.env.TASARIM_SQL_MS;
const pg = spawn(exe('postgres'), ['-D', PG, '-p', String(pgPort), '-c', 'listen_addresses=127.0.0.1', '-c', 'fsync=off', ...(olcum ? ['-c', 'log_duration=on', '-c', 'lc_messages=C'] : [])], { stdio: ['ignore', 'ignore', 'pipe'] });
let kalan = '';
pg.stderr.setEncoding('utf8').on('data', parca => {
  if (!olcum) return;
  const satirlar = (kalan + parca).split('\n');
  kalan = satirlar.pop();
  for (const satir of satirlar) {
    const sure = /duration:\s+(\d+(?:\.\d+)?) ms/.exec(satir);
    if (sure) fs.appendFileSync(olcum, Date.now() + ',' + sure[1] + '\n');
  }
});
for (let i = 0; i < 60 && !(await acik(pgPort)); i++) await new Promise((r) => setTimeout(r, 300));
Object.assign(process.env, { QA_PG_PORT: String(pgPort), QA_PSQL: exe('psql') });
let astro;
const kapat = () => { astro?.kill(); pg.kill(); for (const k of [PG, VERI]) { try { fs.rmSync(k, { recursive: true, force: true }); } catch { /* kilitli */ } } process.exit(0); };
process.on('SIGINT', kapat); process.on('SIGTERM', kapat); process.on('exit', () => pg.kill());

const { psql, baslat, TEST_ANAHTARI } = await import('../yardimci/postgrest-taklit.mjs');
const { migrationlar } = await import('../../scripts/tam-yedek.mjs');
const DB = 'tasarim';
await new Promise((r) => setTimeout(r, 800));
await psql('postgres', `create database ${DB};`);
await psql(DB, `do $$ begin create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; end $$;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  create schema storage; grant usage on schema storage to anon, authenticated, service_role;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, created_at timestamptz default now(), metadata jsonb);
  alter table storage.objects enable row level security;`);
for (const g of migrationlar(KOK)) if (g.surum !== '20261121160000') await psql(DB, 'begin;\n' + fs.readFileSync(path.join(KOK, 'supabase', 'migrations', g.ad), 'utf8') + '\ncommit;');
// İsteğe bağlı yerel test sürücüsü. Her HTTP çağrısında yeni psql.exe
// başlatma maliyetini kaldırır. Uygulamanın bağımlılıkları değişmez.
let sorgu;
if (process.env.TASARIM_PG_MODUL) {
  const { Pool } = createRequire(import.meta.url)(path.resolve(process.env.TASARIM_PG_MODUL));
  const havuz = new Pool({ database: DB, host: '127.0.0.1', port: pgPort, user: 'qa', max: 12,
    types: { getTypeParser: () => x => x } });
  sorgu = async (db, text) => {
    if (db !== DB) throw new Error('Yalnız sentetik test veritabanı kullanılabilir.');
    const istemci = await havuz.connect();
    try {
      const cevap = await istemci.query({ text, rowMode: 'array' });
      return [cevap].flat().flatMap(x => x.rows).map(row => row.join('|')).join('\n');
    } catch (e) {
      await istemci.query('rollback');
      throw Object.assign(e, { kod: e.code });
    } finally {
      istemci.release();
    }
  };
}
const sunucu = await baslat(DB, 0, sorgu);
Object.assign(process.env, { SUPABASE_URL: sunucu.url, SUPABASE_KEY: 'anon', SUPABASE_SUNUCU_ANAHTARI: TEST_ANAHTARI, ILK_KURULUM: '1' });

/* ---------- Sentetik veri (uygulamanın kendi işlevleriyle) ---------- */
let a = 20261213;
const r = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const sec = (d) => d[Math.floor(r() * d.length)];
const GUN = 86_400_000; const simdi = Date.now();
const gunu = (t) => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
const AD = ['Ayşe', 'Mehmet', 'Zeynep', 'Hasan', 'Elif', 'Murat', 'Fatma', 'Emre', 'Selin', 'Burak', 'Derya', 'Kerem'];
const SOYAD = ['Yılmaz', 'Demir', 'Kaya', 'Arslan', 'Şahin', 'Çelik', 'Öztürk', 'Aydın', 'Koç', 'Polat'];
const YER = [['İstanbul', 'Kadıköy'], ['Ankara', 'Çankaya'], ['İzmir', 'Karşıyaka'], ['Bursa', 'Nilüfer'], ['Antalya', 'Muratpaşa'], ['Kocaeli', 'Gölcük'], ['Konya', 'Selçuklu']];
const require = createRequire(pathToFileURL(path.join(KOK, 'package.json')).href);
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const vite = await createServer({ root: KOK, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true }, appType: 'custom' });
const yukle = (p) => vite.ssrLoadModule(p);
const [depo, pd, fd, sema] = await Promise.all(['/src/lib/depo.ts', '/src/lib/pazaryeriDepo.ts', '/src/lib/finansDepo.ts', '/src/lib/sema.ts'].map(yukle));
await depo.magazaOku(true);
delete process.env.ILK_KURULUM;
const m = await depo.magazaGuncelle((x) => { for (const u of x.urunler) u.stok = 400; }, 'Tasarım test verisi');
const urunler = m.urunler.filter((u) => u.durum === 'yayinda');
const agir = urunler.flatMap((u) => Array(u.fiyat < 3000 ? 5 : u.fiyat < 10000 ? 2 : 2).fill(u));
const KOM = { trendyol: 1500, hepsiburada: 1200 };
await pd.envanterAyarlariGuncelle((x) => {
  for (const kanal of ['trendyol', 'hepsiburada']) {
    const k = x.kanallar[kanal];
    k.stokBaslangic = new Date(simdi - 200 * GUN).toISOString();
    k.sonApi = k.sonOtomatikApi = new Date(simdi - 4 * 60_000).toISOString();
    for (const [i, u] of urunler.entries()) if (!(kanal === 'hepsiburada' && i % 4 === 3)) k.urunler[u.id] = { satista: true, kod: (kanal === 'trendyol' ? 'TY' : 'HBV') + String(869000000 + i), komisyonBp: KOM[kanal], fiyat: Math.round(u.fiyat * 1.06), bildirilen: 5, tarih: k.sonApi };
  }
  x.otomasyon.sonCalisma = new Date(simdi - 3 * 60_000).toISOString();
  x.otomasyon.sonOzet = ['Trendyol: 2 yeni sipariş', 'Hepsiburada: değişiklik yok'];
});
await fd.hbUrunleriGuncelle((h) => { for (const [i, u] of urunler.entries()) if (i !== 12) h[u.id] = { kategori: 'elle', oranBp: 1200, desi: 2 + (i % 7), kdv: 20, maliyet: Math.round(u.fiyat * 100 * (0.5 + (i % 4) * 0.05) / 1.2), paketleme: 3500 }; });
// Satış anı maliyeti: geçmiş satışlar için geçerlilik başlangıcı geriye alınır
await fd.topluMaliyetGecerlilikDuzelt(urunler.flatMap((u, i) => i === 12 ? [] : [{ urunId: u.id, gecerlilik: gunu(simdi - 200 * GUN), maliyet: Math.round(u.fiyat * 100 * (0.5 + (i % 4) * 0.05) / 1.2), kdv: 20, gerekce: 'Tasarım test verisi' }]), 'test');

const zamanlar = (n, gun) => Array.from({ length: n }, () => simdi - Math.floor((r() ** 1.25) * gun * GUN) - Math.floor(r() * 6 * 3600_000)).sort((x, y) => x - y);
const web = zamanlar(62, 62).map((t, i) => {
  const adet = r() > 0.8 ? 2 : 1; const u = sec(agir); const toplam = u.fiyat * adet; const yas = (simdi - t) / GUN;
  const durum = i % 17 === 5 ? 'iptal' : yas < 0.6 ? 'odendi' : yas < 1.6 ? 'hazirlaniyor' : yas < 4.5 ? 'kargoda' : 'teslim-edildi';
  const [il, ilce] = sec(YER); const iso = new Date(t).toISOString(); const kargo = toplam >= 1999 ? 0 : 149;
  const kart = r() > 0.25;
  return sema.SiparisSema.parse({
    no: `AL26${String(1200 + i)}`, token: crypto.randomBytes(16).toString('hex'), tarih: iso, durum,
    musteri: { ad: sec(AD), soyad: sec(SOYAD), tel: '0555' + String(1000000 + i), eposta: `musteri${i}@ornek.test` },
    teslimat: { il, ilce, adres: `Sentetik Mah. Deneme Sk. No:${i + 1}` }, fatura: { tip: 'bireysel' },
    kalemler: [{ tip: 'urun', id: u.id, ad: u.ad, sku: u.sku, icerik: '', parcalar: [{ urunId: u.id, adet }], adet, birimFiyat: u.fiyat, indirim: 0, toplam }],
    urunlerToplami: toplam, setIndirimi: 0, sepetIndirimi: 0, kampanyaIndirimi: 0, kargo, toplam: toplam + kargo, stokDusuldu: durum !== 'iptal',
    kargoFirma: ['kargoda', 'teslim-edildi'].includes(durum) ? 'MNG / DHL' : undefined, kargoTakip: ['kargoda', 'teslim-edildi'].includes(durum) ? String(7300000000 + i) : undefined,
    ...(kart ? { paytr: { ref: 'AL' + crypto.randomBytes(16).toString('hex'), test: false, beklemeBitis: 0, sonuc: 'odendi' } } : { odemeYontemi: 'havale' }),
    gecmis: [{ tarih: iso, durum: 'odendi' }, ...(durum !== 'odendi' ? [{ tarih: new Date(Math.min(simdi, t + 8 * 3600_000)).toISOString(), durum }] : [])],
  });
});
const json = (v) => "'" + JSON.stringify(v ?? null).replaceAll("'", "''") + "'::jsonb"; const mt = (v) => v === undefined ? 'null' : "'" + String(v).replaceAll("'", "''") + "'";
await psql(DB, web.map((s) => `insert into public.siparisler (no, token, tarih, durum, musteri, teslimat, fatura, kalemler, urunler_toplami, kargo, toplam, kargo_takip, kargo_firma, stok_dusuldu, paytr, gecmis)
  values (${mt(s.no)}, ${mt(s.token)}, ${mt(s.tarih)}, ${mt(s.durum)}, ${json(s.musteri)}, ${json(s.teslimat)}, ${json(s.fatura)}, ${json(s.kalemler)}, ${s.urunlerToplami}, ${s.kargo}, ${s.toplam}, ${mt(s.kargoTakip)}, ${mt(s.kargoFirma)}, ${s.stokDusuldu}, ${s.paytr ? json(s.paytr) : 'null'}, ${json(s.gecmis)});`).join('\n'));

for (const [kanal, n, taban] of [['trendyol', 104, 11900000000], ['hepsiburada', 46, 4700000000]]) {
  const gelen = zamanlar(n, 62).map((t, i) => {
    const u = sec(agir.filter((x) => kanal === 'trendyol' || urunler.indexOf(x) % 4 !== 3)); const adet = r() > 0.88 ? 2 : 1; const yas = (simdi - t) / GUN;
    const hamDurum = i % 19 === 4 ? 'Cancelled' : i % 23 === 7 && yas > 9 ? 'Returned' : yas < 0.7 ? 'Created' : yas < 1.4 ? 'Picking' : yas < 4 ? 'Shipped' : 'Delivered';
    const tutar = Math.round(u.fiyat * 1.06) * 100 * adet; const [il, ilce] = sec(YER); const ad = sec(AD) + ' ' + sec(SOYAD); const iso = new Date(t).toISOString();
    return { kanal, anahtar: String(taban + i), siparisNo: String(taban + 500 + i), paketNo: String(taban + i), tarih: iso, hamDurum, guncelleme: new Date(Math.min(simdi, t + 2 * GUN)).toISOString(),
      musteri: ad, il, ilce, toplam: tutar, kargoFirma: 'DHL eCommerce Marketplace', ...(hamDurum === 'Shipped' || hamDurum === 'Delivered' ? { kargoTakip: String(7260000000 + i) } : {}),
      sonKargoTarihi: new Date(t + 2 * GUN).toISOString(), fatura: { ad, adres: `Sentetik Cad. No ${i + 1}`, il, ilce },
      kalemler: [{ satirId: 's' + i, [kanal === 'trendyol' ? 'barkod' : 'stokKodu']: (kanal === 'trendyol' ? 'TY' : 'HBV') + String(869000000 + urunler.indexOf(u)), ad: u.ad, adet, tutar, kdvOrani: 20, komisyonBp: KOM[kanal], desi: 4, hamDurum }] };
  });
  await pd.pazaryeriAktar(kanal, gelen, 'excel');
}
// Son stoklar: dolu, azalan ve tükenen karışık
await depo.magazaGuncelle((x) => { for (const [i, u] of x.urunler.entries()) u.stok = [52, 18, 8, 0, 36, 3, 24, 2, 12, 41, 1, 9, 0, 15, 27][i % 15]; }, 'Tasarım test verisi: son stok');

await fd.onMuhasebeAyarKaydet({ posOranBp: 289 });
for (let i = 0; i < 14; i++) await fd.giderEkle({ tarih: gunu(simdi - i * 4 * GUN), tutar: 25000 + Math.floor(r() * 180000), kategori: ['reklam', 'paket', 'diger', 'kargo'][i % 4], not: ['Google reklam', 'Koli ve bant', 'Yazılım aboneliği', 'Kurye'][i % 4], ...(i % 2 ? { kdv: 4000 } : {}) }, undefined, crypto.randomUUID());
const ted = [];
for (const ad of ['Örnek Mutfak Toptan', 'Deneme Züccaciye A.Ş.']) ted.push(await fd.tedarikciKaydet({ ad }));
for (let i = 0; i < 4; i++) {
  const u = urunler[i * 2]; const f = await fd.alisFaturasiKaydet({ tedarikciId: ted[i % 2].id, no: `ORN2026${String(100 + i)}`, tarih: gunu(simdi - (8 + i * 12) * GUN), vade: gunu(simdi + (i * 9 - 4) * GUN),
    kalemler: [{ urunId: u.id, ad: u.ad, adet: 10, birimNet: Math.round(u.fiyat * 100 * 0.55 / 1.2), kdvOrani: 20 }], ekMaliyet: 0, ekMaliyetKdv: 0 });
  if (i < 3) await fd.alisFaturasiOnayla(f.id, { [u.id]: 10 }, true, () => 'elle').catch((e) => console.log('[tasarim] alış onayı: ' + e.message));
}
await fd.tedarikciOdemesiEkle({ tedarikciId: ted[0].id, tarih: gunu(simdi - 3 * GUN), tutar: 4_000_000, yontem: 'banka', not: 'Havale' });
const pazar = await pd.pazaryeriSiparisleriOku();
const kesilmis = pazar.filter((s) => s.kanal === 'trendyol' && s.durum === 'teslim-edildi');
await fd.trendyolKaydet(kesilmis.slice(20).map((s) => { const b = s.toplam; return { id: s.siparisNo, tarih: gunu(Date.parse(s.tarih) + 7 * GUN), brut: b, indirim: 0, iade: 0, komisyon: Math.round(b * 0.15), hizmet: 1319, kargo: 9800, diger: 0, stopaj: Math.round(b / 120) }; }));
let no = 1;
for (const s of pazar.filter((x) => ['teslim-edildi', 'kargoda'].includes(x.durum)).slice(6)) {
  const matrah = Math.round(s.toplam / 1.2);
  await fd.faturaKaydet({ kanal: s.kanal, kayit: s.id, siparisNo: s.siparisNo, paketNo: s.paketNo, no: 'GIB2026' + String(no++).padStart(9, '0'), tarih: gunu(Date.parse(s.tarih) + GUN), alici: s.musteri, matrah, kdv: s.toplam - matrah, toplam: s.toplam });
}
await fd.tahsilatlariEkle([1, 2, 3].map((i) => ({ kanal: i % 2 ? 'trendyol' : 'hepsiburada', tarih: gunu(simdi - i * 7 * GUN), tutar: 2_450_000 + i * 310_000, aciklama: 'Ödeme emri ' + i })));
await psql(DB, `insert into public.yorumlar (siparis_no, urun_id, ad, puan, metin, durum) values ${[0, 1, 2, 3].map((i) => `('AL26${1200 + i}', '${urunler[i].id}', '${AD[i]} ${SOYAD[i][0]}.', ${5 - (i % 2)}, 'Sentetik yorum metni ${i + 1}: ürün özenli paketlenmişti.', '${i < 2 ? 'bekliyor' : 'yayinda'}')`).join(', ')};`).catch((e) => console.log('[tasarim] yorum: ' + e.message));
// Buybox okuması ve 45 günlük lider fiyat geçmişi (sentetik): sizde, geride, zarar sınırı, eski veri ve okunmamış ilan karışık
const bg = await vite.ssrLoadModule('/src/lib/buyboxGecmisi.ts');
await pd.envanterAyarlariGuncelle((a) => { for (const kanal of ['trendyol', 'hepsiburada']) { let i = 0; for (const e of Object.values(a.kanallar[kanal].urunler)) { if (!e.kod) continue; i++; if (i % 6 === 0) continue;
  const biz = e.kanalFiyat || e.ozelFiyat || e.fiyat || 1500; const sira = i % 3 === 1 ? 1 : 2 + (i % 4); const lider = sira === 1 ? biz : Math.round(biz * (i % 5 === 0 ? 0.6 : 0.955));
  e.buybox = { sira, cokSatici: i % 7 !== 1, saticiSayisi: i % 7 === 1 ? 1 : sira + 2, fiyatlar: kanal === 'trendyol' ? [lider] : [lider, Math.round(lider * 1.03), Math.round(lider * 1.06)], tarih: new Date(simdi - (i % 8 === 2 ? 60 : 5) * 3600_000).toISOString() }; } } });
for (let g = 45; g >= 0; g--) for (const kanal of ['trendyol', 'hepsiburada']) { const a = await pd.envanterAyarlariOku(); const m = new Map();
  for (const [id, e] of Object.entries(a.kanallar[kanal].urunler)) if (e.buybox && g % 9 !== 4) m.set(id, { biz: Math.round((e.kanalFiyat || e.ozelFiyat || e.fiyat || 1500) * (g > 20 ? 1.03 : 1)), goruntu: { ...e.buybox, fiyatlar: [Math.round(e.buybox.fiyatlar[0] * (1 + Math.sin(g / 5) * 0.025 + g * 0.001))] } });
  if (m.size) await bg.buyboxGecmisineYaz(kanal, m, gunu(simdi - g * GUN)); }
// Kanal ödeme bildirimi: eşleşen, kısmi ve bankası bekleyen
await fd.hbFinansKaydet([[3, 1_240_000, 'ODM10001'], [10, 1_880_000, 'ODM10002'], [17, 950_000, 'ODM10003']].map(([g, tutar, no]) => ({ id: 'tp-' + no, tur: 'TotalPayment', durum: 'Paid', gelir: true, tutar, kdv: 0, net: tutar, fatura: no, odeme: new Date(simdi - g * GUN).toISOString(), faturaTarihi: gunu(simdi - g * GUN) })), [], { bas: new Date(simdi - 30 * GUN).toISOString(), son: new Date(simdi).toISOString() }).catch((e) => console.log('[tasarim] ödeme bildirimi: ' + e.message));
await fd.tahsilatlariEkle([[2, 1_240_000, 'EFT ODM10001'], [9, 1_300_000, 'EFT ODM10002']].map(([g, tutar, referans]) => ({ kanal: 'hepsiburada', tarih: gunu(simdi - g * GUN), tutar, referans, aciklama: 'D-MARKET havale' })));
await vite.close();

const port = process.env.TASARIM_PORT ?? process.env.PORT ?? '4331';
console.log(`[tasarim] YALITILMIŞ TEST KOPYASI · ${web.length} web + ${pazar.length} pazaryeri siparişi · http://127.0.0.1:${port}/yonetim`);
if (sunucu.sayac.hata.length) console.log('[tasarim] veritabanı uyarıları:', [...new Set(sunucu.sayac.hata)].slice(0, 8));
const yapilandirma = fs.existsSync(path.join(KOK, 'astro.yerel.config.mjs')) ? ['--config', 'astro.yerel.config.mjs'] : [];
// Trendyol ve Hepsiburada taklit edilir (bağlı kanal, sorular ve iade talepleri görünsün diye). Anahtarlar sentetiktir; kanal-taklidi.mjs
// yerel adres dışındaki bütün istekleri durdurduğu için bu süreçte DIS_SERVISLER_KAPALI kaldırılabilir.
const ornekYolu = path.join(os.tmpdir(), 'tasarim-kanal-ornek-' + port + '.json');
fs.writeFileSync(ornekYolu, JSON.stringify(pazar.map((s) => ({ kanal: s.kanal, siparisNo: s.siparisNo, paketNo: s.paketNo, musteri: s.musteri ?? '', urun: s.kalemler[0].ad, kod: s.kalemler[0].barkod ?? s.kalemler[0].stokKodu, tutar: s.toplam / 100 }))));
const kanalOrtami = { TASARIM_KANAL_ORNEK: ornekYolu, DIS_SERVISLER_KAPALI: '', TRENDYOL_SATICI_ID: '1', TRENDYOL_API_KEY: 'sentetik', TRENDYOL_API_SECRET: 'sentetik', TRENDYOL_ORTAM: 'canli',
  HEPSIBURADA_MERCHANT_ID: '00000000-0000-0000-0000-000000000000', HEPSIBURADA_KULLANICI: 'sentetik', HEPSIBURADA_PAROLA: 'sentetik', HEPSIBURADA_USER_AGENT: 'sentetik', HEPSIBURADA_ORTAM: 'canli',
  NODE_OPTIONS: [process.env.NODE_OPTIONS, '--import ' + pathToFileURL(path.join(KOK, 'tests/tasarim/kanal-taklidi.mjs')).href].filter(Boolean).join(' ') };
const derlenmis = process.env.TASARIM_DERLENMIS === '1';
const komut = derlenmis ? ['dist/server/entry.mjs'] : [path.join(KOK, 'node_modules/astro/bin/astro.mjs'), 'dev', ...yapilandirma, '--port', port, '--host', '127.0.0.1'];
function calistir() {
  astro = spawn(process.execPath, komut, { cwd: KOK, env: { ...process.env, ...kanalOrtami, HOST: '127.0.0.1', PORT: port }, stdio: 'inherit' });
  astro.once('exit', kapat);
}
calistir();
// Sunucu yeniden başlatma sınaması aynı sentetik PostgreSQL kümesini kullanır.
if (derlenmis && process.env.TASARIM_YENILE) {
  fs.watchFile(process.env.TASARIM_YENILE, { interval: 500 }, (yeni, eski) => {
    if (yeni.mtimeMs <= eski.mtimeMs || astro.killed) return;
    astro.off('exit', kapat);
    astro.once('exit', calistir);
    astro.kill();
  });
}
