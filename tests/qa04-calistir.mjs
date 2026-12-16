/**
 * AL LULU HOME — QA-04 test yığını çalıştırıcısı (04.12.2026).
 *
 *   node tests/qa04-calistir.mjs [grup ...] [--check] [--derle]
 *   npm run test:qa04            → tüm paketler + astro check + derleme ve istemci paketi taraması
 *
 * Gruplar: unit, finance, invoice, marketplace, stock, security, integration, regression, qa04 (hepsi; varsayılan).
 * Kurallar:
 *  - Herhangi bir paket başarısızsa çıkış kodu 1.
 *  - Veritabanı paketleri (gerçek PostgreSQL) "ATLANDI" derse bu BAŞARI SAYILMAZ: durum NOT-RUN olur ve çıkış kodu 1 olur
 *    (yalnız QA04_VT_ISTEGE_BAGLI=1 ile bilinçli olarak gevşetilir; özet yine NOT-RUN yazar).
 *  - QA_PG_PORT'ta veritabanı yoksa ve PostgreSQL programları bulunursa geçici, yalıtılmış bir küme açılır ve sonunda kapatılır
 *    (QA_PG_BIN ile klasör verilebilir; varsayılan C:/Program Files/PostgreSQL/18/bin).
 *  - Canlı servis anahtarları alt süreçlere AKTARILMAZ (yalnız PATH/sistem değişkenleri ve QA_ ile başlayanlar).
 *  - Sonuçlar QA04_SONUC_KLASORU (varsayılan qa04-sonuc/) altına JSON + CSV olarak yazılır.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KOK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = process.argv.slice(2);
const gruplarIstenen = arg.filter((x) => !x.startsWith('--'));
const CHECK = arg.includes('--check');
const DERLE = arg.includes('--derle');

/** Paket → { dosya, gruplar, vt (gerçek PostgreSQL gerekir), qa (ilişkili QA aşaması) } */
const PAKETLER = [
  { ad: 'kargo-kupon', dosya: 'tests/kargo-kupon.mjs', gruplar: ['unit', 'regression'], qa: 'Sepet' },
  { ad: 'satis-defteri', dosya: 'tests/satis-defteri.mjs', gruplar: ['unit', 'finance'], qa: 'QA-01/03' },
  { ad: 'on-muhasebe', dosya: 'tests/on-muhasebe.mjs', gruplar: ['unit', 'finance'], qa: 'QA-01' },
  { ad: 'qa01-kabul', dosya: 'tests/qa01-kabul.mjs', gruplar: ['finance', 'regression'], qa: 'QA-01' },
  { ad: 'qa02-kabul', dosya: 'tests/qa02-kabul.mjs', gruplar: ['marketplace', 'stock', 'regression'], qa: 'QA-02' },
  { ad: 'qa03-kabul', dosya: 'tests/qa03-kabul.mjs', gruplar: ['regression'], qa: 'QA-03' },
  { ad: 'qa04-kabul', dosya: 'tests/qa04-kabul.mjs', gruplar: ['finance', 'stock', 'regression'], qa: 'QA-04 (agy)' },
  { ad: 'panel-regresyon', dosya: 'tests/panel-regresyon.mjs', gruplar: ['stock', 'regression'], qa: 'Faz 1-9' },
  { ad: 'hb-stok-ty-paket', dosya: 'tests/hb-stok-ty-paket.mjs', gruplar: ['marketplace', 'stock', 'regression'], qa: 'canlı hata 04.12 (22f1e04)' },
  { ad: 'kanal-fiyat-iade', dosya: 'tests/kanal-fiyat-iade.mjs', gruplar: ['unit', 'marketplace'], qa: 'QA-03/04' },
  { ad: 'kargo-desi-hb-fatura', dosya: 'tests/kargo-desi-hb-fatura.mjs', gruplar: ['marketplace', 'finance'], qa: 'QA-04 kargo' },
  { ad: 'maliyet-kargo-paketleme', dosya: 'tests/maliyet-kargo-paketleme.mjs', gruplar: ['unit', 'finance'], qa: 'QA-04 kargo' },
  { ad: 'fatura-taslak', dosya: 'tests/fatura-taslak.mjs', gruplar: ['unit', 'invoice'], qa: 'QA-04 fatura' },
  { ad: 'gib-aktarim', dosya: 'tests/gib-aktarim.mjs', gruplar: ['unit', 'invoice', 'security'], qa: 'QA-04 fatura' },
  { ad: 'gib-fatura-asistani', dosya: 'tests/gib-fatura-asistani.mjs', gruplar: ['invoice', 'marketplace', 'security'], qa: 'GİB Fatura Asistanı' },
  { ad: 'fatura-belge', dosya: 'tests/fatura-belge.mjs', gruplar: ['unit', 'invoice'], qa: 'QA-04 fatura' },
  { ad: 'kargo-etiket', dosya: 'tests/kargo-etiket.mjs', gruplar: ['unit', 'marketplace'], qa: 'Kargo etiketi 07.12' },
  { ad: 'qa04-fatura-referans', dosya: 'tests/qa04/fatura-referans.mjs', gruplar: ['unit', 'invoice'], qa: 'QA-04 §8.5-8.6' },
  { ad: 'qa04-finans-ozellik', dosya: 'tests/qa04/finans-ozellik.mjs', gruplar: ['unit', 'finance'], qa: 'QA-04 §9.3' },
  { ad: 'qa04-pazaryeri-hata', dosya: 'tests/qa04/pazaryeri-hata.mjs', gruplar: ['marketplace'], qa: 'QA-04 §12' },
  { ad: 'qa04-web-kargo-esigi', dosya: 'tests/qa04/web-kargo-esigi.mjs', gruplar: ['unit'], qa: 'QA-04 §15' },
  { ad: 'qa04-hiz-10bin', dosya: 'tests/qa04/hiz-10bin.mjs', gruplar: ['regression'], qa: 'QA-04 §24 hız', node: ['--max-old-space-size=4096'] },
  { ad: 'qa04-f05-kesinti', dosya: 'tests/qa04/f05-kesinti.mjs', gruplar: ['unit', 'finance'], qa: 'Denetim F-05' },
  { ad: 'opt01-fiyat-motoru', dosya: 'tests/opt/fiyat-motoru.mjs', gruplar: ['unit', 'finance'], qa: 'OPT-01 P0-1' },
  { ad: 'opt03-ux-geri-donus', dosya: 'tests/opt/ux-geri-donus.mjs', gruplar: ['unit', 'regression'], qa: 'OPT-03 P0-2' },
  { ad: 'opt06-is-merkezi', dosya: 'tests/opt/is-merkezi.mjs', gruplar: ['unit', 'regression'], qa: 'OPT-06 P1-1' },
  { ad: 'opt02-otomasyon-guvenli', dosya: 'tests/opt/otomasyon-guvenli.mjs', gruplar: ['unit', 'invoice', 'stock'], qa: 'OPT-02 P1-2' },
  { ad: 'opt04-karar-destegi', dosya: 'tests/opt/karar-destegi.mjs', gruplar: ['unit', 'finance'], qa: 'OPT-04 P1-3' },
  { ad: 'opt05-performans-kalite', dosya: 'tests/opt/performans-kalite.mjs', gruplar: ['unit', 'regression'], qa: 'OPT-05 P0-3/P2-2/P3-1' },
  { ad: 'qa05-fatura-duzelt', dosya: 'tests/qa05/fatura-duzelt.mjs', gruplar: ['unit', 'invoice'], qa: 'QA-05 fatura ekranı' },
  { ad: 'qa04-guvenlik', dosya: 'tests/qa04/guvenlik.mjs', gruplar: ['security'], qa: 'QA-04 §8.9/§22' },
  { ad: 'fatura-veritabani', dosya: 'tests/fatura-veritabani.mjs', gruplar: ['integration', 'invoice'], vt: true, qa: 'QA-04 fatura' },
  { ad: 'qa02-veritabani', dosya: 'tests/qa02-veritabani.mjs', gruplar: ['integration', 'stock'], vt: true, qa: 'QA-02' },
  { ad: 'qa04-zigon-zincir', dosya: 'tests/qa04/zigon-zincir.mjs', gruplar: ['integration', 'invoice', 'finance', 'marketplace'], vt: true, qa: 'QA-04 Senaryo A' },
  { ad: 'qa04-uc-kanal-son-urun', dosya: 'tests/qa04/uc-kanal-son-urun.mjs', gruplar: ['integration', 'stock', 'marketplace'], vt: true, qa: 'QA-04 Senaryo F' },
  { ad: 'stab01-webhook-409', dosya: 'tests/opt/webhook-409-eszamanlilik.mjs', gruplar: ['integration', 'stock', 'marketplace'], vt: true, qa: 'STAB-01 Paket 3' },
  { ad: 'qa07-duzeltmeler-1312', dosya: 'tests/qa07/duzeltmeler-1312.mjs', gruplar: ['unit', 'invoice', 'stock', 'regression'], qa: 'QA-07 denetim 13.12' },
  { ad: 'qa07-urun-cekme', dosya: 'tests/qa07/urun-cekme.mjs', gruplar: ['integration', 'stock', 'marketplace'], vt: true, qa: 'QA-07 ürün çekme 13.12' },
  { ad: 'stab01-stok-tavani', dosya: 'tests/opt/stok-tavani.mjs', gruplar: ['integration', 'stock', 'marketplace'], vt: true, qa: 'STAB-01 Paket 5' },
  { ad: 'panel-ux-kabul', dosya: 'tests/opt/panel-ux-kabul.mjs', gruplar: ['unit', 'finance', 'marketplace', 'regression'], qa: 'UX 14.12' },
  { ad: 'stab01-buybox', dosya: 'tests/opt/buybox.mjs', gruplar: ['unit', 'marketplace', 'finance'], qa: 'STAB-01 Paket 6' },
  { ad: 'stab01-paytr-huni', dosya: 'tests/opt/paytr-huni.mjs', gruplar: ['unit', 'finance', 'regression'], qa: 'STAB-01 Paket 7' },
  { ad: 'qa06-eklenti-etiket', dosya: 'tests/qa06/eklenti-etiket.mjs', gruplar: ['unit', 'marketplace'], qa: 'QA-06 eklenti etiketi' },
  { ad: 'qa06-canli-duzeltmeler', dosya: 'tests/qa06/canli-duzeltmeler.mjs', gruplar: ['unit', 'finance'], qa: 'QA-06 canlı inceleme' },
  { ad: 'stab01-sermaye-sadelestirme', dosya: 'tests/opt/sermaye-sadelestirme.mjs', gruplar: ['unit', 'finance', 'regression'], qa: 'STAB-01 Paket 8-9' },
  { ad: 'paket-a-kabul', dosya: 'tests/opt/paket-a-kabul.mjs', gruplar: ['unit', 'finance', 'marketplace', 'regression'], qa: 'Paket A 15.12' },
  { ad: 'paket-b-kabul', dosya: 'tests/opt/paket-b-kabul.mjs', gruplar: ['unit', 'finance', 'invoice', 'stock', 'regression'], qa: 'Paket B 15.12' },
  { ad: 'paket-c-kabul', dosya: 'tests/opt/paket-c-kabul.mjs', gruplar: ['unit', 'marketplace', 'regression'], qa: 'Paket C 15.12' },
  { ad: 'paket-d-kabul', dosya: 'tests/opt/paket-d-kabul.mjs', gruplar: ['unit', 'marketplace', 'stock', 'invoice', 'regression'], qa: 'Paket D 15.12' },
  { ad: 'yerel43-kabul', dosya: 'tests/opt/yerel43-kabul.mjs', gruplar: ['unit', 'marketplace', 'regression'], qa: '7.6 İlan zorunlulukları ve stok teyidi' },
  { ad: 'hakedis-kabul', dosya: 'tests/opt/hakedis-kabul.mjs', gruplar: ['unit', 'finance', 'regression'], qa: '6.5 Hakediş' },
  { ad: 'paket-e-kabul', dosya: 'tests/opt/paket-e-kabul.mjs', gruplar: ['unit', 'finance', 'regression'], qa: 'Paket E 15.12' },
  { ad: 'paket-f-kabul', dosya: 'tests/opt/paket-f-kabul.mjs', gruplar: ['unit', 'regression'], qa: 'Paket F 15.12' },
  { ad: 'paket-g-kabul', dosya: 'tests/opt/paket-g-kabul.mjs', gruplar: ['unit', 'regression'], qa: 'Paket G 15.12' },
];
const GRUPLAR = new Set(['unit', 'finance', 'invoice', 'marketplace', 'stock', 'security', 'integration', 'regression', 'qa04']);
for (const g of gruplarIstenen) if (!GRUPLAR.has(g)) { console.error(`Bilinmeyen grup: ${g}. Gruplar: ${[...GRUPLAR].join(', ')}`); process.exit(2); }
const hepsi = !gruplarIstenen.length || gruplarIstenen.includes('qa04');
const secili = PAKETLER.filter((p) => hepsi || p.gruplar.some((g) => gruplarIstenen.includes(g)));

/** Alt süreç ortamı: canlı anahtarlar aktarılmaz */
const GUVENLI = /^(PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES.*|NUMBER_OF_PROCESSORS|PROCESSOR_.*|OS|LANG|LC_.*|TERM|NODE_OPTIONS|QA_.*|QA04_.*)$/i;
const ortam = Object.fromEntries(Object.entries(process.env).filter(([k]) => GUVENLI.test(k)));
ortam.TZ = 'Europe/Istanbul';

const sonucKlasoru = path.resolve(KOK, process.env.QA04_SONUC_KLASORU ?? 'qa04-sonuc');
fs.mkdirSync(sonucKlasoru, { recursive: true });
ortam.QA04_SONUC_KLASORU = sonucKlasoru;

/* ---------- Yalıtılmış PostgreSQL (gerekirse) ---------- */
const portAcik = (port) => new Promise((r) => { const s = net.connect({ host: '127.0.0.1', port }, () => { s.end(); r(true); }); s.on('error', () => r(false)); });
async function bosPort() { return new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); }); }
let pgSurec; let pgKlasor;
async function veritabaniHazirla() {
  if (!secili.some((p) => p.vt)) return;
  const istenen = Number(process.env.QA_PG_PORT ?? 0);
  if (istenen && await portAcik(istenen)) { ortam.QA_PG_PORT = String(istenen); console.log(`PostgreSQL: mevcut yerel küme (port ${istenen})`); return; }
  const bin = process.env.QA_PG_BIN ?? 'C:/Program Files/PostgreSQL/18/bin';
  const exe = (ad) => path.join(bin, process.platform === 'win32' ? ad + '.exe' : ad);
  if (!fs.existsSync(exe('initdb')) || !fs.existsSync(exe('postgres'))) { console.log('PostgreSQL programları bulunamadı (QA_PG_BIN). Veritabanı paketleri NOT-RUN olacak.'); return; }
  pgKlasor = fs.mkdtempSync(path.join(os.tmpdir(), 'qa04-pg-'));
  const init = spawnSync(exe('initdb'), ['-D', pgKlasor, '-U', 'qa', '-A', 'trust', '-E', 'UTF8', '--locale=C'], { encoding: 'utf8' });
  if (init.status !== 0) { console.log('initdb başarısız: ' + (init.stderr || '').slice(0, 300)); return; }
  const port = await bosPort();
  pgSurec = spawn(exe('postgres'), ['-D', pgKlasor, '-p', String(port), '-c', 'listen_addresses=127.0.0.1'], { stdio: 'ignore' });
  for (let i = 0; i < 60 && !(await portAcik(port)); i++) await new Promise((r) => setTimeout(r, 500));
  if (!(await portAcik(port))) { console.log('Geçici PostgreSQL açılmadı.'); return; }
  ortam.QA_PG_PORT = String(port);
  ortam.QA_PSQL = exe('psql');
  console.log(`PostgreSQL: geçici yalıtılmış küme açıldı (port ${port}, ${pgKlasor})`);
}
function veritabaniKapat() {
  if (pgSurec) { pgSurec.kill(); pgSurec = undefined; }
  if (pgKlasor) { try { fs.rmSync(pgKlasor, { recursive: true, force: true }); } catch { /* süreç kapanırken kilitli kalabilir */ } }
}

/* ---------- Çalıştırma ---------- */
function calistir(komut, args, zamanAsimi = 900_000) {
  return new Promise((r) => {
    const t0 = Date.now();
    const c = spawn(komut, args, { cwd: KOK, env: ortam, shell: false });
    let cikti = '';
    c.stdout.on('data', (d) => { cikti += d; });
    c.stderr.on('data', (d) => { cikti += d; });
    const z = setTimeout(() => { cikti += '\nZAMAN AŞIMI'; c.kill(); }, zamanAsimi);
    c.on('close', (kod) => { clearTimeout(z); r({ kod, cikti, ms: Date.now() - t0 }); });
  });
}

const sonuclar = [];
await veritabaniHazirla();
try {
  // Önce derleme: güvenlik paketi güncel istemci paketini (dist/client) tarasın (eski ya da eksik çıktı taranmaz)
  if (DERLE || hepsi) {
    process.stdout.write(`▸ ${'derleme (astro build)'.padEnd(28)} `);
    fs.rmSync(path.join(KOK, 'dist'), { recursive: true, force: true });
    const r = await calistir(process.execPath, [path.join(KOK, 'node_modules/astro/bin/astro.mjs'), 'build']);
    fs.writeFileSync(path.join(sonucKlasoru, 'derleme.log'), r.cikti);
    const durum = r.kod === 0 && fs.existsSync(path.join(KOK, 'dist', 'client')) ? 'PASS' : 'FAIL';
    sonuclar.push({ paket: 'derleme', dosya: 'astro build', qa: '§20', gruplar: 'qa04', durum, gecen: 0, kalan: durum === 'PASS' ? 0 : 1, sn: Math.round(r.ms / 100) / 10 });
    console.log(`${durum.padEnd(8)} ${(r.ms / 1000).toFixed(1)} sn`);
    if (!secili.some((p) => p.ad === 'qa04-guvenlik')) secili.push(PAKETLER.find((p) => p.ad === 'qa04-guvenlik'));
  }
  for (const p of secili) {
    process.stdout.write(`▸ ${p.ad.padEnd(28)} `);
    const r = await calistir(process.execPath, [...(p.node ?? []), p.dosya]);
    const gecen = (r.cikti.match(/^\s*PASS\b/gm) ?? []).length;
    const kalan = (r.cikti.match(/^\s*FAIL\b/gm) ?? []).length;
    const atlandi = /ATLANDI/.test(r.cikti);
    const durum = atlandi ? 'NOT-RUN' : r.kod === 0 && kalan === 0 ? 'PASS' : 'FAIL';
    sonuclar.push({ paket: p.ad, dosya: p.dosya, qa: p.qa, gruplar: p.gruplar.join(' '), durum, gecen, kalan, sn: Math.round(r.ms / 100) / 10, vt: !!p.vt });
    fs.writeFileSync(path.join(sonucKlasoru, p.ad + '.log'), r.cikti);
    console.log(`${durum.padEnd(8)} ${String(gecen).padStart(3)} geçti ${String(kalan).padStart(2)} kaldı  ${(r.ms / 1000).toFixed(1)} sn`);
  }
  if (CHECK || hepsi) {
    process.stdout.write(`▸ ${'astro check'.padEnd(28)} `);
    const r = await calistir(process.execPath, [path.join(KOK, 'node_modules/astro/bin/astro.mjs'), 'check']);
    const hata = Number(/(\d+)\s+errors?/i.exec(r.cikti)?.[1] ?? (r.kod === 0 ? 0 : 1));
    sonuclar.push({ paket: 'astro-check', dosya: 'astro check', qa: 'tip denetimi', gruplar: 'qa04', durum: r.kod === 0 && hata === 0 ? 'PASS' : 'FAIL', gecen: 0, kalan: hata, sn: Math.round(r.ms / 100) / 10 });
    fs.writeFileSync(path.join(sonucKlasoru, 'astro-check.log'), r.cikti);
    console.log(`${sonuclar.at(-1).durum.padEnd(8)} ${hata} hata  ${(r.ms / 1000).toFixed(1)} sn`);
  }
} finally {
  veritabaniKapat();
}

const say = (d) => sonuclar.filter((x) => x.durum === d).length;
const toplamTest = sonuclar.reduce((t, x) => t + x.gecen + x.kalan, 0);
const ozet = { tarih: new Date().toISOString(), gruplar: gruplarIstenen.length ? gruplarIstenen : ['qa04'], paket: sonuclar.length, PASS: say('PASS'), FAIL: say('FAIL'), 'NOT-RUN': say('NOT-RUN'), testGecen: sonuclar.reduce((t, x) => t + x.gecen, 0), testToplam: toplamTest, sonuclar };
fs.writeFileSync(path.join(sonucKlasoru, 'ozet.json'), JSON.stringify(ozet, null, 2));
fs.writeFileSync(path.join(sonucKlasoru, 'ozet.csv'), '\ufeffpaket;dosya;qa;gruplar;durum;gecen;kalan;sn\n' + sonuclar.map((x) => [x.paket, x.dosya, x.qa, x.gruplar, x.durum, x.gecen, x.kalan, x.sn].join(';')).join('\n') + '\n');
console.log(`\nQA-04: ${ozet.PASS} paket PASS, ${ozet.FAIL} FAIL, ${ozet['NOT-RUN']} NOT-RUN · ${ozet.testGecen}/${toplamTest} test geçti · sonuçlar: ${sonucKlasoru}`);
const vtGevsek = process.env.QA04_VT_ISTEGE_BAGLI === '1';
process.exit(ozet.FAIL > 0 || (ozet['NOT-RUN'] > 0 && !vtGevsek) ? 1 : 0);
