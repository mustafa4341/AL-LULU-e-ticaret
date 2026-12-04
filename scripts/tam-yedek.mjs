#!/usr/bin/env node
/**
 * AL LULU HOME — tam yedek ve geri yükleme (QA02-007). Ek paket gerektirmez (Node + geri yükleme için psql).
 *
 *   node scripts/tam-yedek.mjs yedekle       --hedef <özel klasör> [--env <.env dosyası>] [--saklama 14] [--bildir]
 *   node scripts/tam-yedek.mjs dogrula       <yedek klasörü>
 *   node scripts/tam-yedek.mjs geri-yukle    <yedek klasörü> --db <ad> [--host 127.0.0.1 --port 5432 --kullanici x --psql <yol>] [--onay]
 *   node scripts/tam-yedek.mjs karsilastir   <yedek klasörü> --db <ad> [...]
 *
 * - yedekle YALNIZ OKUR (REST GET). Ürün, sipariş, stok, finans, sözleşme, e-posta kaydı, yorum, kilit/ayar, dosya (base64) ve depolama
 *   (Storage) nesnelerini alır; her dosyanın SHA-256 özeti, satır sayıları ve finans toplamları manifest.json'a yazılır.
 *   Okuma sırasında mağaza/finans/ayar sürümü değişirse yedek baştan alınır; üç denemede sabitlenmezse "tutarli: false" yazılır.
 * - geri-yukle --onay verilmezse YALNIZ PROVADIR. Boş hedefe, tek veritabanı işlemi içinde yazar; sayı/toplam tutmazsa hepsi geri alınır.
 *   Canlı veritabanına (bilinen proje) yazmayı reddeder. Dış servisler geri yüklenen kopyada kapalı başlar.
 * - durum.json: son başarı/hata, boyut, dosya ve eksik sayısı, son geri yükleme denemesi. --saklama N: son N TAM yedek kalır.
 * - --bildir: yalnız son yedek durumunu (tarih, boyut) panele yazar. Verilmezse canlı veritabanına hiçbir şey yazılmaz.
 * - Parola/anahtar hiçbir çıktıya yazılmaz. Yedek müşteri bilgisi içerir: özel klasörde tutun, Git'e eklemeyin.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const KOK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CANLI_PROJE = 'yrbvywobqnrqqvkndvqj';
export const YEDEK_SURUMU = 1;
/** Tablolar yükleme sırasıyla (bağımlılık önce). `anahtar`: sayfalama ve karşılaştırma sırası. */
export const TABLOLAR = [
  { ad: 'site_ayarlari', anahtar: ['id'], sayfa: 1 },
  { ad: 'kategoriler', anahtar: ['id'], sayfa: 200 },
  { ad: 'urunler', anahtar: ['id'], sayfa: 100 },
  { ad: 'setler', anahtar: ['id'], sayfa: 100 },
  { ad: 'siparisler', anahtar: ['no'], sayfa: 200 },
  { ad: 'sozlesmeler', anahtar: ['no'], sayfa: 25 },
  { ad: 'pazaryeri_siparisleri', anahtar: ['id'], sayfa: 200 },
  { ad: 'envanter_ayarlari', anahtar: ['id'], sayfa: 1 },
  { ad: 'stok_hareketleri', anahtar: ['id'], sayfa: 1000 },
  { ad: 'stok_islem_defteri', anahtar: ['anahtar'], sayfa: 1000, istegeBagli: true },
  { ad: 'eposta_kayitlari', anahtar: ['anahtar'], sayfa: 500 },
  { ad: 'yorumlar', anahtar: ['id'], sayfa: 200 },
  { ad: 'medya_dosyalari', anahtar: ['yol'], sayfa: 2, agir: true },
  { ad: 'magaza_yedekler', anahtar: ['id'], sayfa: 5, agir: true },
  { ad: 'istek_sinirlari', anahtar: ['anahtar'], sayfa: 500 },
  { ad: 'pazaryeri_senkron_kilidi', anahtar: ['id'], sayfa: 10 },
  // zamanlayici_ayari 20261202104000 ile anon/public erişimine kapatıldı (REVOKE ALL); REST 401/403 döner ve geri yüklemede zaten sıfırlanır
  { ad: 'zamanlayici_ayari', anahtar: ['id'], sayfa: 10, istegeBagli: true, restKapaliOlabilir: true },
];
/** Geri yüklenen kopyada taşınmayan, çalışma anına ait tablolar (kilit/hız sınırı sayaçları) yine yedeklenir ama karşılaştırmada sayılmaz */
const GECICI = new Set(['istek_sinirlari', 'pazaryeri_senkron_kilidi', 'zamanlayici_ayari']);

const sha = (v) => createHash('sha256').update(v).digest('hex');
const md5 = (v) => createHash('md5').update(v).digest('hex');
const bekle = (ms) => new Promise((t) => setTimeout(t, ms));
const secenekler = (dizi) => {
  const s = { _: [] };
  for (let i = 0; i < dizi.length; i++) {
    if (!dizi[i].startsWith('--')) { s._.push(dizi[i]); continue; }
    const a = dizi[i].slice(2);
    if (dizi[i + 1] !== undefined && !dizi[i + 1].startsWith('--')) s[a] = dizi[++i]; else s[a] = true;
  }
  return s;
};
function envOku(dosya) {
  const v = {};
  for (const satir of fs.readFileSync(dosya, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(satir);
    if (m) v[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2').trim();
  }
  return v;
}
const git = (...a) => { try { return execFileSync('git', ['-C', KOK, ...a], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return undefined; } };
export const migrationlar = (kok = KOK) => fs.readdirSync(path.join(kok, 'supabase', 'migrations')).filter((x) => /^\d{14}_.*\.sql$/.test(x)).sort()
  .map((ad) => ({ ad, surum: ad.slice(0, 14), sha256: sha(fs.readFileSync(path.join(kok, 'supabase', 'migrations', ad))) }));

/** Finans kaydının sayı ve tutar özeti (kuruş). Uygulama koduna bağlı değildir: her listedeki kayıt sayısı ve `tutar` toplamı. */
export function finansOzeti(ham) {
  const f = JSON.parse(ham);
  const ozet = { md5: md5(ham), semaSurumu: f.semaSurumu ?? 0, listeler: {}, tutarlar: {} };
  for (const [k, v] of Object.entries(f)) {
    if (Array.isArray(v)) {
      ozet.listeler[k] = v.length;
      const t = v.reduce((a, x) => a + (Number.isFinite(x?.tutar) ? x.tutar : 0), 0);
      if (t) ozet.tutarlar[k] = t;
    } else if (v && typeof v === 'object') ozet.listeler[k] = Object.keys(v).length;
  }
  return ozet;
}

/** Yedekten hesaplanan iş toplamları: geri yüklemeden sonra aynı formülle veritabanından yeniden hesaplanır */
export function isToplamlari(veri) {
  const satir = (ad) => veri[ad] ?? [];
  const finansSatiri = satir('medya_dosyalari').find((x) => x.yol === '_finans/kayitlar.json');
  const finansHam = finansSatiri?.veri_base64 ? Buffer.from(finansSatiri.veri_base64, 'base64').toString('utf8') : undefined;
  return {
    stokToplam: satir('urunler').reduce((t, x) => t + x.stok, 0),
    webSiparisToplam: satir('siparisler').reduce((t, x) => t + Number(x.toplam ?? 0), 0),
    pazaryeriToplam: satir('pazaryeri_siparisleri').reduce((t, x) => t + Number(x.veri?.toplam ?? 0), 0),
    stokHareketFarki: satir('stok_hareketleri').reduce((t, x) => t + (x.sonraki - x.onceki), 0),
    paytrIslem: (satir('site_ayarlari')[0]?.paytr_stok_islemleri ?? []).length + satir('stok_islem_defteri').length,
    medyaBayt: satir('medya_dosyalari').reduce((t, x) => t + Number(x.boyut ?? 0), 0),
    finans: finansHam ? finansOzeti(finansHam) : null,
  };
}

/* ------------------------------------------------------------------ YEDEKLE */
async function getir(kaynak, yol, secenek = {}, deneme = 0, izinliDurumlar = [404]) {
  const y = await fetch(kaynak.url + yol, { ...secenek, headers: { ...kaynak.basliklar, ...(secenek.headers ?? {}) }, signal: AbortSignal.timeout(60_000) }).catch((e) => ({ ok: false, status: 0, ag: e }));
  if (y.ok || izinliDurumlar.includes(y.status)) return y;
  if ((y.status === 0 || y.status === 429 || y.status >= 500) && deneme < 4) { await bekle(500 * 2 ** deneme); return getir(kaynak, yol, secenek, deneme + 1, izinliDurumlar); }
  throw new Error(`Okuma başarısız: ${yol.split('?')[0]} (HTTP ${y.status})`);
}
async function tabloOku(kaynak, t) {
  const sirala = t.anahtar.map((k) => k + '.asc').join(',');
  const izinli = t.restKapaliOlabilir ? [401, 403, 404] : [404];
  const sayfaOku = (atla, sayim) => getir(kaynak, `/rest/v1/${t.ad}?select=*&order=${sirala}&limit=${t.sayfa}&offset=${atla}`, { headers: sayim ? { Prefer: 'count=exact' } : {} }, 0, izinli);
  const ilk = await sayfaOku(0, true);
  if (izinli.includes(ilk.status)) return undefined;
  const sayfalar = [await ilk.json()];
  const beklenen = Number(/\/(\d+)$/.exec(ilk.headers.get('content-range') ?? '')?.[1] ?? NaN);
  if (!Number.isFinite(beklenen)) throw new Error(`${t.ad}: satır sayısı alınamadı.`);
  const kalan = [];
  for (let atla = t.sayfa; atla < beklenen; atla += t.sayfa) kalan.push(atla);
  // Büyük dosyalar tek tek inmesin: aynı anda en çok 6 sayfa
  await Promise.all(Array.from({ length: Math.min(6, kalan.length) }, async () => {
    for (let atla = kalan.shift(); atla !== undefined; atla = kalan.shift()) sayfalar[atla / t.sayfa] = await (await sayfaOku(atla, false)).json();
  }));
  const satirlar = sayfalar.flat();
  const kimlikler = new Set(satirlar.map((x) => t.anahtar.map((k) => x[k]).join('|')));
  if (satirlar.length !== beklenen || kimlikler.size !== beklenen) throw new Error(`${t.ad}: ${kimlikler.size}/${beklenen} satır okundu; yedek eksik olurdu.`);
  return satirlar;
}
async function surumIzi(kaynak) {
  const [m, e, f, s, p] = await Promise.all([
    getir(kaynak, '/rest/v1/site_ayarlari?select=surum&id=eq.1').then((y) => y.json()),
    getir(kaynak, '/rest/v1/envanter_ayarlari?select=surum&id=eq.1').then((y) => y.json()),
    getir(kaynak, '/rest/v1/medya_dosyalari?select=veri_base64&yol=eq._finans%2Fkayitlar.json').then((y) => y.json()),
    getir(kaynak, '/rest/v1/siparisler?select=no', { method: 'HEAD', headers: { Prefer: 'count=exact' } }).then((y) => y.headers.get('content-range')),
    getir(kaynak, '/rest/v1/stok_hareketleri?select=id&order=id.desc&limit=1').then((y) => y.json()),
  ]);
  const dosya = await getir(kaynak, '/rest/v1/medya_dosyalari?select=yol,boyut,aktif&order=yol.asc&limit=1000').then((y) => y.json());
  return JSON.stringify([m[0]?.surum, e[0]?.surum, f[0] ? md5(f[0].veri_base64) : null, s, p[0]?.id, dosya]);
}
async function depolamaListesi(kaynak, kova, on = '') {
  const liste = [];
  for (let atla = 0; ; atla += 100) {
    const y = await getir(kaynak, `/storage/v1/object/list/${kova}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prefix: on, limit: 100, offset: atla, sortBy: { column: 'name', order: 'asc' } }) });
    if (y.status === 404) return undefined;
    const parca = await y.json();
    for (const x of parca) {
      const yol = on ? `${on}/${x.name}` : x.name;
      if (x.id === null || x.id === undefined) liste.push(...(await depolamaListesi(kaynak, kova, yol) ?? []));
      else liste.push({ yol, boyut: x.metadata?.size, tur: x.metadata?.mimetype });
    }
    if (parca.length < 100) return liste;
  }
}

export async function yedekle({ url, anahtar, sunucuAnahtari, hedef, gunluk = console.log, depolama = true }) {
  const kaynak = { url: url.replace(/\/+$/, ''), basliklar: { apikey: anahtar, Authorization: `Bearer ${anahtar}`, 'x-sunucu-anahtari': sunucuAnahtari } };
  const damga = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '');
  const klasor = path.join(hedef, `allulu-tam-${damga}`);
  if (fs.existsSync(klasor)) throw new Error('Hedef klasör zaten var: ' + klasor);
  // Yarım kalan yedek tam sanılmasın: iş bitene kadar ".yarim" adıyla durur
  const yarim = klasor + '.yarim';
  fs.mkdirSync(path.join(yarim, 'tablolar'), { recursive: true });
  const eksikler = [];
  let veri;
  let tutarli = false;
  // Büyük ve değişmeyen dosyalar önce, sürekli değişen kayıtlar kısa bir pencerede okunur: 5 dakikalık eşitleme araya girmesin
  const oku = async (t) => {
    const s = await tabloOku(kaynak, t);
    if (s === undefined) { if (!t.istegeBagli) eksikler.push({ tur: 'tablo', ad: t.ad, neden: 'bulunamadı' }); return; }
    veri[t.ad] = s;
  };
  const sirala = (v) => Object.fromEntries(TABLOLAR.filter((t) => v[t.ad]).map((t) => [t.ad, v[t.ad]]));
  for (let deneme = 1; deneme <= 3 && !tutarli; deneme++) {
    veri = {};
    eksikler.length = 0;
    await Promise.all(TABLOLAR.filter((t) => t.agir).map(oku));
    for (let pencere = 1; pencere <= 4 && !tutarli; pencere++) {
      const once = await surumIzi(kaynak);
      await Promise.all(TABLOLAR.filter((t) => !t.agir).map(oku));
      const kayitlar = await getir(kaynak, '/rest/v1/medya_dosyalari?select=*&yol=like._*&order=yol.asc&limit=50').then((y) => y.json());
      const yeni = new Map(kayitlar.filter((x) => x.yol.startsWith('_')).map((x) => [x.yol, x]));
      veri.medya_dosyalari = [...(veri.medya_dosyalari ?? []).filter((x) => !yeni.has(x.yol)), ...yeni.values()].sort((a, b) => (a.yol < b.yol ? -1 : 1));
      const iz = await surumIzi(kaynak);
      const dosyaListesi = JSON.parse(iz).at(-1);
      const tamListe = JSON.stringify(dosyaListesi.map((x) => x.yol).sort()) === JSON.stringify(veri.medya_dosyalari.map((x) => x.yol).sort());
      tutarli = iz === once && tamListe;
      gunluk(`okuma ${deneme}.${pencere}: ${Object.values(veri).reduce((t, x) => t + x.length, 0)} satır${tutarli ? ' · tutarlı' : ' · bu sırada veri değişti, yeniden okunuyor'}`);
      if (!tamListe) break;
    }
  }
  veri = sirala(veri);
  const dosyalar = [];
  const yaz = (ad, icerik) => { const yol = path.join(yarim, ad); fs.mkdirSync(path.dirname(yol), { recursive: true }); fs.writeFileSync(yol, icerik); dosyalar.push({ ad: ad.replaceAll('\\', '/'), boyut: icerik.length, sha256: sha(icerik) }); };
  const tablolar = [];
  for (const [ad, satirlar] of Object.entries(veri)) {
    const metin = satirlar.map((x) => JSON.stringify(x)).join('\n');
    yaz(`tablolar/${ad}.ndjson.gz`, zlib.gzipSync(Buffer.from(metin, 'utf8'), { level: 9 }));
    tablolar.push({ ad, satir: satirlar.length, icerikSha256: sha(metin) });
  }
  // Base64 içerik ile kayıtlı boyut uyuşmuyorsa dosya bozuktur
  for (const m of veri.medya_dosyalari ?? []) {
    const n = m.veri_base64 ? Buffer.from(m.veri_base64, 'base64').length : 0;
    if (m.boyut !== null && m.boyut !== undefined && n !== m.boyut) eksikler.push({ tur: 'dosya', ad: m.yol, neden: `kayıtlı boyut ${m.boyut}, içerik ${n}` });
  }
  let depolamaDosya = [];
  if (depolama) {
    const liste = await depolamaListesi(kaynak, 'medya');
    if (liste === undefined) eksikler.push({ tur: 'depolama', ad: 'medya', neden: 'kova bulunamadı' });
    const kuyruk = [...(liste ?? [])];
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let x = kuyruk.shift(); x; x = kuyruk.shift()) {
        const y = await getir(kaynak, `/storage/v1/object/medya/${x.yol.split('/').map(encodeURIComponent).join('/')}`);
        if (!y.ok) { eksikler.push({ tur: 'depolama', ad: x.yol, neden: 'HTTP ' + y.status }); continue; }
        yaz(`depolama/medya/${x.yol}`, Buffer.from(await y.arrayBuffer()));
        depolamaDosya.push(x.yol);
      }
    }));
    gunluk(`depolama: ${depolamaDosya.length} dosya`);
  }
  const sema = await getir(kaynak, '/rest/v1/rpc/sema_surumu', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then((y) => (y.ok ? y.json() : undefined)).catch(() => undefined);
  const gocler = migrationlar();
  for (const g of gocler) yaz(`sema/migrations/${g.ad}`, fs.readFileSync(path.join(KOK, 'supabase', 'migrations', g.ad)));
  const manifest = {
    tur: 'allulu-tam-yedek', surum: YEDEK_SURUMU, tarih: new Date().toISOString(),
    kaynak: { projeOzeti: sha(new URL(kaynak.url).hostname).slice(0, 12), semaSurumu: sema?.surum ?? null },
    uygulama: { commit: git('rev-parse', 'HEAD') ?? null, dal: git('branch', '--show-current') ?? null, temiz: git('status', '--porcelain') === '' },
    // Şema sürümü bildirilmiyorsa yedek, 20261202 paketinden önceki şemadandır: geri yükleme o sürüme kurar, sonra yenileri uygular
    semaSon: sema?.surum ? String(sema.surum) : veri.stok_islem_defteri ? '20261202105000' : gocler.filter((g) => g.surum < '20261202').at(-1)?.surum,
    tam: eksikler.length === 0 && tutarli, tutarli, eksikler, tablolar, depolama: { adet: depolamaDosya.length }, toplamlar: isToplamlari(veri), dosyalar,
  };
  fs.writeFileSync(path.join(yarim, 'manifest.json'), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(yarim, 'manifest.sha256'), sha(fs.readFileSync(path.join(yarim, 'manifest.json'))) + '  manifest.json\n');
  fs.writeFileSync(path.join(yarim, 'OKUBENI.txt'), [
    'AL LULU HOME tam yedek', '', 'Bu klasörde müşteri bilgileri vardır. Kimseyle paylaşmayın, Git deposuna eklemeyin.',
    manifest.tam ? 'Durum: TAM ve tutarlı.' : 'Durum: EKSİK. Ayrıntı manifest.json > eksikler / tutarli.', '',
    'Doğrula : node scripts/tam-yedek.mjs dogrula <bu klasör>',
    'Prova   : node scripts/tam-yedek.mjs geri-yukle <bu klasör> --db <boş veritabanı>',
    'Kur     : aynı komut + --onay',
  ].join('\r\n'));
  fs.renameSync(yarim, klasor);
  return { klasor, manifest };
}

/* ------------------------------------------------------------------ DOĞRULA */
export function dogrula(klasor) {
  const hatalar = [];
  const ham = fs.readFileSync(path.join(klasor, 'manifest.json'));
  const manifest = JSON.parse(ham);
  if (manifest.tur !== 'allulu-tam-yedek') throw new Error('Bu klasör tam yedek değil.');
  if (manifest.surum > YEDEK_SURUMU) throw new Error(`Yedek daha yeni bir araçla alınmış (biçim ${manifest.surum}, bu araç ${YEDEK_SURUMU}).`);
  const imza = fs.existsSync(path.join(klasor, 'manifest.sha256')) ? fs.readFileSync(path.join(klasor, 'manifest.sha256'), 'utf8').split(/\s/)[0] : undefined;
  if (imza !== sha(ham)) hatalar.push('manifest.json özeti tutmuyor');
  for (const d of manifest.dosyalar) {
    const yol = path.join(klasor, d.ad);
    if (!path.resolve(yol).startsWith(path.resolve(klasor) + path.sep)) { hatalar.push('geçersiz yol: ' + d.ad); continue; }
    if (!fs.existsSync(yol)) { hatalar.push('eksik dosya: ' + d.ad); continue; }
    if (sha(fs.readFileSync(yol)) !== d.sha256) hatalar.push('bozuk dosya: ' + d.ad);
  }
  const veri = {};
  for (const t of manifest.tablolar) {
    try {
      const metin = zlib.gunzipSync(fs.readFileSync(path.join(klasor, 'tablolar', t.ad + '.ndjson.gz'))).toString('utf8');
      veri[t.ad] = metin ? metin.split('\n').map((x) => JSON.parse(x)) : [];
      if (veri[t.ad].length !== t.satir) hatalar.push(`${t.ad}: ${veri[t.ad].length}/${t.satir} satır`);
      if (sha(metin) !== t.icerikSha256) hatalar.push(`${t.ad}: içerik özeti tutmuyor`);
    } catch (e) { hatalar.push(`${t.ad}: okunamadı (${e.message})`); }
  }
  if (!hatalar.length && JSON.stringify(isToplamlari(veri)) !== JSON.stringify(manifest.toplamlar)) hatalar.push('iş toplamları tutmuyor');
  return { manifest, veri, hatalar };
}

/* --------------------------------------------------------------- GERİ YÜKLE */
function psqlCalistir(b, sql) {
  return new Promise((tamam, ret) => {
    const p = spawn(b.psql ?? 'psql', ['-h', b.host ?? '127.0.0.1', '-p', String(b.port ?? 5432), '-U', b.kullanici ?? 'postgres', '-d', b.db, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'], { env: { ...process.env, PGCLIENTENCODING: 'UTF8' }, windowsHide: true });
    let out = ''; let err = '';
    p.stdout.setEncoding('utf8').on('data', (x) => { out += x; });
    p.stderr.setEncoding('utf8').on('data', (x) => { err += x; });
    p.on('error', ret);
    p.on('close', (kod) => (kod === 0 ? tamam(out.trim()) : ret(new Error(err.split('\n').filter((x) => /ERROR|FATAL/.test(x)).join(' | ') || err))));
    p.stdin.on('error', () => undefined);
    p.stdin.end(sql, 'utf8');
  });
}
/** Depolama dosyaları: kopyanın medya klasörüne yazılır (uygulama yerelde bu klasörden okur) */
export function depolamaCikar(klasor, hedef) {
  const kok = path.join(klasor, 'depolama', 'medya');
  if (!fs.existsSync(kok)) return 0;
  fs.cpSync(kok, hedef, { recursive: true, errorOnExist: false });
  return fs.readdirSync(hedef, { recursive: true }).length;
}
const dolar = (metin) => { let t = '$y$'; for (let i = 0; metin.includes(t); i++) t = `$y${i}$`; return t + metin + t; };
export function hedefDenetle(b) {
  const h = String(b.host ?? '127.0.0.1').toLowerCase();
  if (!b.db) throw new Error('--db verilmedi.');
  if (h.includes(CANLI_PROJE) || String(b.kullanici ?? '').includes(CANLI_PROJE)) throw new Error('Hedef CANLI veritabanı. Bu araç canlıya geri yükleme yapmaz.');
  const yerel = ['127.0.0.1', 'localhost', '::1'].includes(h);
  if (!yerel && b['yeni-proje'] !== h) throw new Error(`Uzak hedef için --yeni-proje ${h} yazarak hedefin yeni ve boş bir proje olduğunu onaylayın.`);
}
/** Tablo içeriğini veritabanından aynı biçimde okur (karşılaştırma ve doğrulama için) */
async function dbOku(b, adlar) {
  const veri = {};
  for (const t of TABLOLAR.filter((x) => adlar.includes(x.ad))) {
    const cikti = await psqlCalistir(b, `select coalesce(string_agg(to_jsonb(r)::text, E'\\n' order by ${t.anahtar.map((k) => `r."${k}"`).join(', ')}), '') from public."${t.ad}" r;`);
    veri[t.ad] = cikti ? cikti.split(/\r?\n/).map((x) => JSON.parse(x)) : [];
  }
  return veri;
}
const sirali = (v) => Array.isArray(v) ? v.map(sirali) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sirali(v[k])])) : v;
const zaman = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v) && Number.isFinite(Date.parse(v)) ? 'T' + Date.parse(v) : v);
const esit = (a, b) => JSON.stringify(sirali(a)) === JSON.stringify(sirali(b)) || zaman(a) === zaman(b);

/** Yedek ile veritabanını satır satır, yedekteki her sütun üzerinden karşılaştırır. Yeni migration'ın eklediği sütunlar fark sayılmaz. */
export async function karsilastir(klasor, b) {
  const { manifest, veri, hatalar } = dogrula(klasor);
  if (hatalar.length) throw new Error('Yedek bozuk: ' + hatalar.join('; '));
  const adlar = manifest.tablolar.map((t) => t.ad).filter((x) => !GECICI.has(x));
  const db = await dbOku(b, adlar);
  const farklar = [];
  for (const ad of adlar) {
    const t = TABLOLAR.find((x) => x.ad === ad);
    const kimlik = (x) => t.anahtar.map((k) => x[k]).join('|');
    const yeni = new Map((db[ad] ?? []).map((x) => [kimlik(x), x]));
    if (yeni.size !== veri[ad].length) farklar.push(`${ad}: yedek ${veri[ad].length}, veritabanı ${yeni.size} satır`);
    for (const x of veri[ad]) {
      const y = yeni.get(kimlik(x));
      if (!y) { farklar.push(`${ad}/${kimlik(x)}: satır yok`); continue; }
      for (const k of Object.keys(x)) {
        // paytr_stok_islemleri 20261202101000 ile ayrı tabloya taşınır: toplam aşağıda denetlenir
        if (ad === 'site_ayarlari' && k === 'paytr_stok_islemleri') continue;
        if (!esit(x[k], y[k])) farklar.push(`${ad}/${kimlik(x)}.${k} farklı`);
      }
    }
  }
  const islem = Number(await psqlCalistir(b, `select (select count(*) from jsonb_array_elements(coalesce((select paytr_stok_islemleri from public.site_ayarlari where id = 1), '[]')))
    + (case when to_regclass('public.stok_islem_defteri') is null then 0 else (xpath('/row/c/text()', query_to_xml('select count(*) c from public.stok_islem_defteri', false, true, '')))[1]::text::int end);`));
  if (islem !== manifest.toplamlar.paytrIslem) farklar.push(`stok işlem anahtarı: yedek ${manifest.toplamlar.paytrIslem}, veritabanı ${islem}`);
  const t1 = { ...manifest.toplamlar, paytrIslem: 0 };
  const t2 = { ...isToplamlari(db), paytrIslem: 0 };
  if (JSON.stringify(sirali(t1)) !== JSON.stringify(sirali(t2))) farklar.push('iş toplamları farklı: ' + JSON.stringify(t1) + ' ≠ ' + JSON.stringify(t2));
  return { farklar, toplamlar: t2, tablo: adlar.length, satir: adlar.reduce((n, a) => n + veri[a].length, 0) };
}

export async function geriYukle(klasor, b, { onay = false, gunluk = console.log, migrationKok = klasor } = {}) {
  hedefDenetle(b);
  const { manifest, veri, hatalar } = dogrula(klasor);
  if (hatalar.length) throw new Error('Yedek bozuk, geri yüklenmedi: ' + hatalar.slice(0, 5).join('; '));
  if (!manifest.tam && !b.eksik) throw new Error('Yedek eksik/tutarsız. Bilerek devam etmek için --eksik yazın. Eksikler: ' + manifest.eksikler.map((x) => x.ad).join(', '));
  const gocKlasoru = path.join(migrationKok, 'sema', 'migrations');
  const gocler = fs.readdirSync(gocKlasoru).filter((x) => /^\d{14}_.*\.sql$/.test(x)).sort();
  // pg_cron/pg_net kurulumu yalnız Supabase'de çalışır ve canlı zamanlayıcıyı başlatır: geri yüklemede uygulanmaz
  const atlanan = gocler.filter((g) => g.startsWith('20261121160000'));
  const kurulacak = gocler.filter((g) => !atlanan.includes(g));
  const onceki = kurulacak.filter((g) => g.slice(0, 14) <= manifest.semaSon);
  const sonraki = kurulacak.filter((g) => g.slice(0, 14) > manifest.semaSon);
  const dolu = await psqlCalistir(b, `select count(*) from pg_tables where schemaname = 'public';`);
  if (Number(dolu) > 0) throw new Error(`Hedef veritabanı boş değil (${dolu} tablo). Geri yükleme yalnız boş hedefe yapılır; var olan veri silinmez.`);
  const roller = `do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
  end $$;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  create schema if not exists storage;
  do $$ begin if to_regclass('storage.buckets') is null then
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, created_at timestamptz default now(), metadata jsonb);
    alter table storage.objects enable row level security;
  end if; end $$;`;
  const parcalar = ['\\set ON_ERROR_STOP on', 'begin;', roller];
  const gocEkle = (g) => parcalar.push(`-- ${g}`, fs.readFileSync(path.join(gocKlasoru, g), 'utf8').replace(/^﻿/, '').replace(/^\s*(begin|commit)\s*;\s*$/gim, ''), `set local search_path = public;`);
  onceki.forEach(gocEkle);
  parcalar.push('set constraints all deferred;');
  for (const t of TABLOLAR) {
    const satirlar = veri[t.ad];
    if (!satirlar || GECICI.has(t.ad)) continue;
    parcalar.push(`alter table public."${t.ad}" disable trigger user;`, `delete from public."${t.ad}";`);
    for (let i = 0; i < satirlar.length; i += t.ad === 'medya_dosyalari' || t.ad === 'magaza_yedekler' ? 5 : 100) {
      const dilim = satirlar.slice(i, i + (t.ad === 'medya_dosyalari' || t.ad === 'magaza_yedekler' ? 5 : 100));
      const json = dolar(JSON.stringify(dilim));
      // Yazılabilir sütunlar veritabanından alınır (üretilen/generated sütunlar yazılmaz, yedekte olmayanlar varsayılanını alır)
      const sutunlar = [...new Set(dilim.flatMap((x) => Object.keys(x)))].map((x) => `'${x.replace(/'/g, "''")}'`).join(',');
      parcalar.push(`do $do$ declare s text; begin
        select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into s from information_schema.columns
          where table_schema = 'public' and table_name = '${t.ad}' and is_generated = 'NEVER' and column_name in (${sutunlar});
        execute 'insert into public."${t.ad}" (' || s || ') overriding system value select ' || s || ' from jsonb_populate_recordset(null::public."${t.ad}", $1)' using ${json}::jsonb;
      end $do$;`);
    }
    parcalar.push(`alter table public."${t.ad}" enable trigger user;`,
      `do $seq$ declare k text; d text; begin
        for k in select column_name from information_schema.columns where table_schema = 'public' and table_name = '${t.ad}' loop
          d := pg_get_serial_sequence('public."${t.ad}"', k);
          if d is not null then execute format('select setval(%L, greatest(coalesce((select max(%I) from public."${t.ad}"), 0), 1))', d, k); end if;
        end loop; end $seq$;`);
    parcalar.push(`do $say$ begin if (select count(*) from public."${t.ad}") <> ${satirlar.length} then raise exception '${t.ad}: satır sayısı tutmadı'; end if; end $say$;`);
  }
  sonraki.forEach(gocEkle);
  // Toplamlar aynı işlem içinde denetlenir; tutmazsa hiçbir şey kaydedilmez
  const f = manifest.toplamlar;
  parcalar.push(`do $top$ begin
    if (select coalesce(sum(stok), 0) from public.urunler) <> ${f.stokToplam} then raise exception 'stok toplamı tutmadı'; end if;
    if (select coalesce(sum(toplam), 0) from public.siparisler) <> ${f.webSiparisToplam} then raise exception 'sipariş toplamı tutmadı'; end if;
    ${f.finans ? `if (select md5(convert_from(decode(veri_base64, 'base64'), 'UTF8')) from public.medya_dosyalari where yol = '_finans/kayitlar.json') <> '${f.finans.md5}' then raise exception 'finans kaydı tutmadı'; end if;` : ''}
  end $top$;`,
  // Geri yüklenen kopya kendiliğinden dış servis çağırmaz
  `do $z$ begin if to_regclass('public.zamanlayici_ayari') is not null then execute 'delete from public.zamanlayici_ayari'; end if; end $z$;`,
  onay ? 'commit;' : 'rollback;');
  gunluk(`${onay ? 'GERİ YÜKLEME' : 'PROVA (kayıt yapılmaz)'}: ${onceki.length} migration → ${manifest.tablolar.length} tablo → ${sonraki.length} yeni migration`);
  await psqlCalistir(b, parcalar.join('\n'));
  return { onay, uygulanan: [...onceki, ...sonraki], atlanan, tablo: manifest.tablolar.length };
}

/* --------------------------------------------------- ŞİFRELİ İKİNCİ KOPYA */
const SIFRE_BASLIK = Buffer.from('ALLULU1\0', 'ascii');

function tumDosyalar(kok, alt = '') {
  const sonuc = [];
  for (const g of fs.readdirSync(path.join(kok, alt), { withFileTypes: true })) {
    const bagil = alt ? `${alt}/${g.name}` : g.name;
    if (g.isDirectory()) sonuc.push(...tumDosyalar(kok, bagil));
    else if (g.isFile()) sonuc.push(bagil);
  }
  return sonuc.sort();
}

/** Doğrulanmış tam yedek klasörünü AES-256-GCM (scrypt anahtar türetmeli) tek dosyaya şifreler. */
export function sifrele(klasor, ciktiDosya, parola) {
  if (typeof parola !== 'string' || parola.trim().length < 12) {
    throw new Error('Şifreli yedek parolası en az 12 karakter olmalıdır (YEDEK_SIFRE ortam değişkeni).');
  }
  const d = dogrula(klasor);
  if (d.hatalar.length) throw new Error('Bozuk yedek şifrelenemez: ' + d.hatalar.join('; '));
  const paket = {
    bicim: 1,
    klasorAdi: path.basename(path.resolve(klasor)),
    dosyalar: tumDosyalar(klasor).map((ad) => ({
      ad,
      veriBase64: fs.readFileSync(path.join(klasor, ad)).toString('base64'),
    })),
  };
  const sikistirilmis = zlib.gzipSync(Buffer.from(JSON.stringify(paket), 'utf8'), { level: 6 });
  const tuz = randomBytes(16);
  const iv = randomBytes(12);
  const anahtar = scryptSync(parola, tuz, 32, { N: 16384, r: 8, p: 1 });
  const cipher = createCipheriv('aes-256-gcm', anahtar, iv);
  const sifreli = Buffer.concat([cipher.update(sikistirilmis), cipher.final()]);
  const etiket = cipher.getAuthTag();
  const tamVeri = Buffer.concat([SIFRE_BASLIK, tuz, iv, etiket, sifreli]);
  fs.mkdirSync(path.dirname(path.resolve(ciktiDosya)), { recursive: true });
  fs.writeFileSync(ciktiDosya, tamVeri);
  const ozet = sha(tamVeri);
  fs.writeFileSync(ciktiDosya + '.sha256', `${ozet}  ${path.basename(ciktiDosya)}\n`);
  return { dosya: path.resolve(ciktiDosya), boyut: tamVeri.length, sha256: ozet };
}

/** AES-256-GCM şifreli yedeği çözer ve SHA-256 manifest bütünlüğünü doğrular. */
export function sifreCoz(sifreliDosya, hedefKlasor, parola) {
  if (typeof parola !== 'string' || !parola) throw new Error('Şifre çözmek için parola gerekli (YEDEK_SIFRE).');
  const ham = fs.readFileSync(sifreliDosya);
  if (ham.length < 53 || !ham.subarray(0, 8).equals(SIFRE_BASLIK)) throw new Error('Geçerli bir şifreli Al Lulu yedeği değil.');
  const tuz = ham.subarray(8, 24);
  const iv = ham.subarray(24, 36);
  const etiket = ham.subarray(36, 52);
  const govde = ham.subarray(52);
  const anahtar = scryptSync(parola, tuz, 32, { N: 16384, r: 8, p: 1 });
  let acik;
  try {
    const decipher = createDecipheriv('aes-256-gcm', anahtar, iv);
    decipher.setAuthTag(etiket);
    acik = Buffer.concat([decipher.update(govde), decipher.final()]);
  } catch {
    throw new Error('Şifre çözülemedi: parola yanlış veya şifreli dosya değiştirilmiş.');
  }
  const paket = JSON.parse(zlib.gunzipSync(acik).toString('utf8'));
  const kok = path.resolve(hedefKlasor);
  if (fs.existsSync(kok) && fs.readdirSync(kok).length > 0) throw new Error('Hedef klasör boş olmalı: ' + kok);
  fs.mkdirSync(kok, { recursive: true });
  for (const d of paket.dosyalar ?? []) {
    const tamYol = path.resolve(kok, d.ad);
    if (!tamYol.startsWith(kok + path.sep)) throw new Error('Geçersiz arşiv dosya yolu: ' + d.ad);
    fs.mkdirSync(path.dirname(tamYol), { recursive: true });
    fs.writeFileSync(tamYol, Buffer.from(d.veriBase64, 'base64'));
  }
  const dogrulama = dogrula(kok);
  if (dogrulama.hatalar.length) throw new Error('Çözülen yedek doğrulaması başarısız: ' + dogrulama.hatalar.join('; '));
  return { klasor: kok, manifest: dogrulama.manifest };
}

/* --------------------------------------------------------- DURUM ve SAKLAMA */
const durumOku = (hedef) => { try { return JSON.parse(fs.readFileSync(path.join(hedef, 'durum.json'), 'utf8')); } catch { return {}; } };
const durumYaz = (hedef, x) => { try { fs.writeFileSync(path.join(hedef, 'durum.json'), JSON.stringify({ ...durumOku(hedef), ...x }, null, 2)); } catch { /* durum dosyası yedeği engellemez */ } };
/** Son N tam yedek kalır. Son geçerli tam yedek, yeni alınan ve okunamayan/eksik yedekler asla otomatik silinmez. */
export function eskileriSil(hedef, saklama, yeni) {
  if (!Number.isInteger(saklama) || saklama < 2) throw new Error('--saklama en az 2 olmalı (son geçerli yedek silinmesin).');
  // 2 saatten eski yarım kalmış denemeleri temizle
  const eskiSinir = Date.now() - 2 * 3600_000;
  for (const y of fs.readdirSync(hedef).filter((x) => /^allulu-tam-\d{8}T\d{6}\.yarim$/.test(x))) {
    try { if (fs.statSync(path.join(hedef, y)).mtimeMs < eskiSinir) fs.rmSync(path.join(hedef, y), { recursive: true, force: true }); } catch { /* yoksay */ }
  }
  const tamlar = fs.readdirSync(hedef).filter((x) => /^allulu-tam-\d{8}T\d{6}$/.test(x)).sort().reverse()
    .filter((x) => { try { return JSON.parse(fs.readFileSync(path.join(hedef, x, 'manifest.json'), 'utf8')).tam === true; } catch { return false; } });
  const silinecek = tamlar.slice(saklama).filter((x) => path.resolve(hedef, x) !== path.resolve(yeni));
  for (const x of silinecek) fs.rmSync(path.join(hedef, x), { recursive: true });
  return silinecek;
}
export function eskiSifrelileriSil(ikinciHedef, saklama, yeniDosya) {
  if (!Number.isInteger(saklama) || saklama < 2 || !fs.existsSync(ikinciHedef)) return [];
  const dosyalar = fs.readdirSync(ikinciHedef).filter((x) => /^allulu-tam-\d{8}T\d{6}\.allulu\.enc$/.test(x)).sort().reverse();
  const silinecek = dosyalar.slice(saklama).filter((x) => path.resolve(ikinciHedef, x) !== path.resolve(yeniDosya));
  for (const x of silinecek) {
    fs.rmSync(path.join(ikinciHedef, x), { force: true });
    fs.rmSync(path.join(ikinciHedef, x + '.sha256'), { force: true });
  }
  return silinecek;
}

/* -------------------------------------------------------------------- KOMUT */
async function ana() {
  const [komut, ...kalan] = process.argv.slice(2);
  const s = secenekler(kalan);
  if (komut === 'yedekle') {
    const env = s.env ? envOku(s.env) : process.env;
    const { SUPABASE_URL: url, SUPABASE_KEY: anahtar, SUPABASE_SUNUCU_ANAHTARI: sunucuAnahtari } = env;
    if (!url || !anahtar || !sunucuAnahtari) throw new Error('SUPABASE_URL, SUPABASE_KEY ve SUPABASE_SUNUCU_ANAHTARI gerekli.');
    if (typeof s.hedef !== 'string') throw new Error('--hedef <özel klasör> gerekli.');
    const hedef = path.resolve(s.hedef);
    if (hedef === KOK || hedef.startsWith(KOK + path.sep)) throw new Error('Yedek proje klasörünün içine alınmaz (Git deposu herkese açık).');
    fs.mkdirSync(hedef, { recursive: true });
    let klasor, manifest, d;
    try {
      ({ klasor, manifest } = await yedekle({ url, anahtar, sunucuAnahtari, hedef }));
      d = dogrula(klasor);
    } catch (e) { durumYaz(hedef, { sonHata: new Date().toISOString(), hata: e.message }); throw e; }
    const boyut = manifest.dosyalar.reduce((t, x) => t + x.boyut, 0);
    const tam = manifest.tam && !d.hatalar.length;
    const silinen = tam && s.saklama ? eskileriSil(hedef, Number(s.saklama), klasor) : [];
    let ikinciBilgi;
    if (tam && typeof s['ikinci-hedef'] === 'string') {
      const ikinci = path.resolve(s['ikinci-hedef']);
      if (ikinci === KOK || ikinci.startsWith(KOK + path.sep) || ikinci === hedef) {
        throw new Error('--ikinci-hedef proje klasörü dışında ve birincil hedeften farklı bir konum olmalıdır.');
      }
      const parolaEnv = typeof s['parola-env'] === 'string' ? s['parola-env'] : 'YEDEK_SIFRE';
      const parola = env[parolaEnv] ?? process.env[parolaEnv];
      if (!parola) throw new Error(`İkinci konuma şifreli yedek için ${parolaEnv} ortam değişkeni (en az 12 karakter) tanımlanmalıdır.`);
      const cikti = path.join(ikinci, path.basename(klasor) + '.allulu.enc');
      ikinciBilgi = sifrele(klasor, cikti, parola);
      if (s.saklama) eskiSifrelileriSil(ikinci, Number(s.saklama), cikti);
      console.log(`Şifreli ikinci kopya: ${ikinciBilgi.dosya} (${(ikinciBilgi.boyut / 1048576).toFixed(2)} MB)`);
    }
    durumYaz(hedef, {
      sonDeneme: manifest.tarih,
      ...(tam ? { sonBasari: manifest.tarih, hata: undefined } : { hata: 'eksik/bozuk yedek' }),
      boyut, dosya: manifest.dosyalar.length, eksik: manifest.eksikler.length, klasor: path.basename(klasor),
      saklama: s.saklama ? Number(s.saklama) : 'elle',
      ...(ikinciBilgi ? { ikinciKopya: { dosya: path.basename(ikinciBilgi.dosya), boyut: ikinciBilgi.boyut, sha256: ikinciBilgi.sha256, tarih: manifest.tarih } } : {}),
    });
    if (silinen.length) console.log('Saklama süresi dolan eski yedekler silindi: ' + silinen.join(', '));
    // Yalnız açıkça istenirse panele bildirilir (tek küçük durum kaydı yazar; müşteri verisi içermez)
    if (s.bildir === true) {
      const veri = Buffer.from(JSON.stringify({ tarih: manifest.tarih, tam, boyut, dosya: manifest.dosyalar.length, eksik: manifest.eksikler.length, ...(durumOku(hedef).sonGeriYukleme ? { geriYuklemeTarihi: durumOku(hedef).sonGeriYukleme } : {}) }));
      const y = await fetch(url.replace(/\/+$/, '') + '/rest/v1/medya_dosyalari', { method: 'POST', headers: { apikey: anahtar, Authorization: `Bearer ${anahtar}`, 'x-sunucu-anahtari': sunucuAnahtari, 'content-type': 'application/json', Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ yol: '_yedek/tam.json', icerik_turu: 'application/json', boyut: veri.length, veri_base64: veri.toString('base64'), aktif: true }) });
      console.log(y.ok ? 'Durum panele bildirildi.' : `Durum panele bildirilemedi (HTTP ${y.status}); yedek etkilenmedi.`);
    }
    console.log(`Yedek: ${klasor}\nDurum: ${manifest.tam && !d.hatalar.length ? 'TAM' : 'EKSİK'} · ${manifest.tablolar.map((t) => `${t.ad} ${t.satir}`).join(', ')} · depolama ${manifest.depolama.adet}`);
    for (const x of [...manifest.eksikler.map((e) => `${e.ad}: ${e.neden}`), ...d.hatalar]) console.log('  - ' + x);
    process.exitCode = manifest.tam && !d.hatalar.length ? 0 : 2;
  } else if (komut === 'dogrula') {
    const d = dogrula(s._[0]);
    console.log(d.hatalar.length ? 'BOZUK\n' + d.hatalar.join('\n') : `SAĞLAM · ${d.manifest.tarih} · ${d.manifest.tam ? 'tam' : 'EKSİK: ' + d.manifest.eksikler.map((x) => x.ad).join(', ')}`);
    process.exitCode = d.hatalar.length ? 2 : 0;
  } else if (komut === 'geri-yukle') {
    const r = await geriYukle(s._[0], s, { onay: s.onay === true });
    if (r.onay) durumYaz(path.dirname(path.resolve(s._[0])), { sonGeriYukleme: new Date().toISOString() });
    console.log(r.onay ? `Geri yüklendi: ${r.tablo} tablo, ${r.uygulanan.length} migration. Uygulamayı DIS_SERVISLER_KAPALI=1 ile açın.` : 'Prova başarılı: hiçbir şey kaydedilmedi. Kurmak için --onay ekleyin.');
  } else if (komut === 'karsilastir') {
    const r = await karsilastir(s._[0], s);
    console.log(r.farklar.length ? `FARK VAR (${r.farklar.length})\n` + r.farklar.slice(0, 50).join('\n') : `AYNI · ${r.tablo} tablo, ${r.satir} satır`);
    process.exitCode = r.farklar.length ? 2 : 0;
  } else if (komut === 'sifrele') {
    const parolaEnv = typeof s['parola-env'] === 'string' ? s['parola-env'] : 'YEDEK_SIFRE';
    const env = s.env ? envOku(s.env) : process.env;
    if (typeof s.cikti !== 'string') throw new Error('--cikti <dosya.allulu.enc> gerekli.');
    const r = sifrele(s._[0], s.cikti, env[parolaEnv] ?? process.env[parolaEnv]);
    console.log(`Şifrelendi: ${r.dosya} · SHA-256 ${r.sha256}`);
  } else if (komut === 'sifre-coz') {
    const parolaEnv = typeof s['parola-env'] === 'string' ? s['parola-env'] : 'YEDEK_SIFRE';
    const env = s.env ? envOku(s.env) : process.env;
    if (typeof s.hedef !== 'string') throw new Error('--hedef <boş klasör> gerekli.');
    const r = sifreCoz(s._[0], s.hedef, env[parolaEnv] ?? process.env[parolaEnv]);
    console.log(`Çözüldü ve doğrulandı: ${r.klasor} · ${r.manifest.tarih}`);
  } else {
    console.log('Kullanım: yedekle | dogrula | geri-yukle | karsilastir | sifrele | sifre-coz (ayrıntı dosya başında)');
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) ana().catch((e) => { console.error('HATA: ' + e.message); process.exitCode = 1; });
