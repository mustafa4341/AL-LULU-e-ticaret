/**
 * QA-04 §8.9 / §22 — Güvenlik: zararlı XML (XXE, entity bombası), ZIP bombası / bozuk ZIP, düzenli ifade yavaşlatması (ReDoS),
 * istemci paketinde sır sızıntısı, eklenti izinleri. Yalnız yerel kod ve sentetik dosyalarla; dış servise saldırı yapılmaz.
 * Çalıştırma: node tests/qa04/guvenlik.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { test, bitir, yukle, assert, KOK } from './_ortam.mjs';

const fb = await yukle('/src/lib/faturaBelge.ts');

/** Tek kayıtlı ZIP üretir; `beyanAcik` ile yerel/merkezi başlıktaki açık boyut yalan söylenebilir (bomba taklidi) */
function zip(ad, icerik, { yontem = 8, beyanAcik } = {}) {
  const ham = Buffer.from(icerik);
  const veri = yontem === 8 ? zlib.deflateRawSync(ham) : ham;
  const adB = Buffer.from(ad);
  const acik = beyanAcik ?? ham.length;
  const yerel = Buffer.alloc(30); yerel.writeUInt32LE(0x04034b50, 0); yerel.writeUInt16LE(20, 4); yerel.writeUInt16LE(yontem, 8);
  yerel.writeUInt32LE(veri.length, 18); yerel.writeUInt32LE(acik, 22); yerel.writeUInt16LE(adB.length, 26);
  const merkez = Buffer.alloc(46); merkez.writeUInt32LE(0x02014b50, 0); merkez.writeUInt16LE(20, 4); merkez.writeUInt16LE(20, 6); merkez.writeUInt16LE(yontem, 10);
  merkez.writeUInt32LE(veri.length, 20); merkez.writeUInt32LE(acik, 24); merkez.writeUInt16LE(adB.length, 28); merkez.writeUInt32LE(0, 42);
  const govde = Buffer.concat([yerel, adB, veri]);
  const dizin = Buffer.concat([merkez, adB]);
  const son = Buffer.alloc(22); son.writeUInt32LE(0x06054b50, 0); son.writeUInt16LE(1, 8); son.writeUInt16LE(1, 10);
  son.writeUInt32LE(dizin.length, 12); son.writeUInt32LE(govde.length, 16);
  return Buffer.concat([govde, dizin, son]);
}
const FATURA = `<?xml version="1.0" encoding="UTF-8"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><cbc:ID>GIB2026000000001</cbc:ID></Invoice>`;

await test('QA04-GUV-XML-01', 'XXE: dış varlık (file:///, http://) içeren DOCTYPE reddedilir; dosya/ağ okunmaz', async () => {
  for (const x of [
    `<?xml version="1.0"?><!DOCTYPE Invoice [<!ENTITY x SYSTEM "file:///C:/Windows/win.ini">]><Invoice>&x;</Invoice>`,
    `<?xml version="1.0"?><!DOCTYPE Invoice [<!ENTITY % p SYSTEM "http://127.0.0.1:1/x.dtd"> %p;]><Invoice/>`,
    `<?xml version="1.0"?><!doctype Invoice SYSTEM "http://127.0.0.1:1/x.dtd"><Invoice/>`,
  ]) assert.throws(() => fb.satisBelgesiOku(x), /güvenli değil/);
});

await test('QA04-GUV-XML-02', 'Varlık bombası ("billion laughs") anında reddedilir', async () => {
  let x = '<?xml version="1.0"?><!DOCTYPE l [<!ENTITY l0 "ha">';
  for (let i = 1; i < 10; i++) x += `<!ENTITY l${i} "${`&l${i - 1};`.repeat(10)}">`;
  x += ']><Invoice>&l9;</Invoice>';
  const t0 = Date.now();
  assert.throws(() => fb.satisBelgesiOku(x), /güvenli değil/);
  assert.ok(Date.now() - t0 < 200);
});

await test('QA04-GUV-XML-03', 'ZIP içindeki XXE de reddedilir (ZIP yolu aynı korumadan geçer)', async () => {
  const xmller = fb.belgeXmlleri('a.zip', zip('fatura.xml', `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><Invoice>&e;</Invoice>`));
  assert.equal(xmller.length, 1);
  assert.throws(() => fb.satisBelgesiOku(xmller[0]), /güvenli değil/);
});

await test('QA04-GUV-ZIP-01', 'ZIP bombası: başlıkta küçük görünüp 60 MB açılan kayıt belleği doldurmaz (5 MB sınırında hata)', async () => {
  const bomba = zip('fatura.xml', Buffer.alloc(60 * 1024 * 1024, 0x20), { beyanAcik: 1000 });
  assert.ok(bomba.length < 200_000, 'sıkışık hali küçük: ' + bomba.length);
  const t0 = Date.now();
  assert.throws(() => fb.belgeXmlleri('bomba.zip', bomba), (e) => e instanceof RangeError || /büyük|large|length/i.test(String(e.message)));
  assert.ok(Date.now() - t0 < 3000, 'hızlı durmalı');
});

await test('QA04-GUV-ZIP-02', 'Açıkça büyük beyan edilen kayıt atlanır; bozuk/kısaltılmış ZIP ve rastgele bayt hata verir, süreç çökmez', async () => {
  assert.deepEqual(fb.belgeXmlleri('b.zip', zip('fatura.xml', 'x', { beyanAcik: 6 * 1024 * 1024 })), []);
  const iyi = zip('fatura.xml', FATURA);
  assert.equal(fb.belgeXmlleri('iyi.zip', iyi)[0], FATURA);
  for (const bozuk of [iyi.subarray(0, iyi.length - 10), Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40, 0xff)]), Buffer.from('%PDF-1.7 ...')]) {
    assert.throws(() => fb.belgeXmlleri('bozuk', bozuk));
  }
});

await test('QA04-GUV-ZIP-03', 'Yol geçişi adı ("../../x.xml") dosya sistemine yazılmaz; yalnız bellekte okunur', async () => {
  const r = fb.zipCoz(zip('../../../evil.xml', FATURA));
  assert.equal(r[0].ad, '../../../evil.xml');
  assert.ok(!fs.existsSync(path.resolve(KOK, '..', '..', '..', 'evil.xml')));
});

await test('QA04-GUV-REDOS-01', 'Kapanmayan etiketlerle şişirilmiş 2 MB XML okuyucuyu kilitlemez (< 3 sn)', async () => {
  const x = '<?xml version="1.0"?><Invoice>' + '<cbc:Note>'.repeat(40_000) + 'a'.repeat(1_500_000) + '<cbc:SignatureValue>' + 'A'.repeat(100) + '</cbc:SignatureValue></Invoice>';
  const t0 = Date.now();
  const b = fb.satisBelgesiOku(x);
  const ms = Date.now() - t0;
  assert.ok(ms < 3000, `süre ${ms} ms`);
  assert.equal(b.notlar.length, 0);
});

await test('QA04-GUV-IMZA-01', 'İmza ALANI aranır ama imza doğrulandı denmez: boş/kısa SignatureValue imzasız sayılır', async () => {
  const govde = (imza) => `<Invoice><cbc:ID>GIB2026000000001</cbc:ID>${imza}</Invoice>`;
  assert.equal(fb.satisBelgesiOku(govde('<ds:SignatureValue></ds:SignatureValue>')).imzali, false);
  assert.equal(fb.satisBelgesiOku(govde('<ds:SignatureValue>abc</ds:SignatureValue>')).imzali, false);
  assert.equal(fb.satisBelgesiOku(govde('')).imzali, false);
  assert.equal(fb.satisBelgesiOku(govde(`<ds:SignatureValue>${'Q'.repeat(64)}</ds:SignatureValue>`)).imzali, true);
  const kaynak = fs.readFileSync(path.join(KOK, 'src/pages/yonetim/finans/faturalar.astro'), 'utf8');
  assert.ok(!/belgesi doğrulanıp eşleştirildi/.test(kaynak), 'yükleme mesajı imzayı doğrulanmış gibi göstermemeli');
});

await test('QA04-GUV-PAKET-01', 'İstemci paketi (dist/client) varsa: sır adı / sunucu anahtarı / yönetim sayfası içermez', async () => {
  const kok = path.join(KOK, 'dist', 'client');
  if (!fs.existsSync(kok)) { console.log('        (dist/client yok — önce "npx astro build"; bu kontrol test:qa04 içinde derlemeden sonra koşar)'); throw new Error('NOT-RUN: derleme çıktısı yok'); }
  const yasak = /SUPABASE_SUNUCU|service_role|sb_secret_|PAYTR_MERCHANT_(KEY|SALT)|TRENDYOL_API_(KEY|SECRET)|HEPSIBURADA_PAROLA|SMTP_PAROLA|YONETIM_PAROLA|OTURUM_GIZLI|CRON_SECRET|ZAMANLAYICI_ANAHTARI|YONETIM_GIRIS_YOLU|merchant_salt/;
  const bul = [];
  const gez = (d) => { for (const a of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, a.name); if (a.isDirectory()) gez(p); else if (/\.(js|mjs|html|css|json|txt|map)$/i.test(a.name) && yasak.test(fs.readFileSync(p, 'utf8'))) bul.push(path.relative(kok, p)); } };
  gez(kok);
  assert.deepEqual(bul, []);
  assert.ok(!fs.existsSync(path.join(kok, 'yonetim')), 'yönetim sayfaları statik paket içinde olmamalı');
});

await test('QA04-GUV-EKLENTI-01', 'GİB eklentisi: yalnız storage izni; içerik betiği yalnız GİB alan adları ve panelin Faturalar sayfası; panel köprüsü kaynak denetler', async () => {
  const m = JSON.parse(fs.readFileSync(path.join(KOK, 'araclar/gib-eklentisi/manifest.json'), 'utf8'));
  assert.deepEqual(m.permissions, ['storage']);
  const eslesmeler = m.content_scripts.flatMap((c) => c.matches);
  assert.ok(eslesmeler.every((x) => /^https:\/\/(earsivportal(test)?\.efatura\.gov\.tr\/\*|alluluhome\.com\/yonetim\/finans\/faturalar\*)$/.test(x)), eslesmeler.join(','));
  const panel = fs.readFileSync(path.join(KOK, 'araclar/gib-eklentisi/panel.js'), 'utf8');
  assert.match(panel, /location\.origin !== 'https:\/\/alluluhome\.com'/);
  const cekirdek = fs.readFileSync(path.join(KOK, 'araclar/gib-eklentisi/gib-cekirdek.js'), 'utf8')
    + fs.readFileSync(path.join(KOK, 'araclar/gib-eklentisi/gib-dosya.js'), 'utf8')
    + fs.readFileSync(path.join(KOK, 'araclar/gib-eklentisi/gib.js'), 'utf8');
  assert.ok(!/document\.cookie|localStorage\.getItem\(['"]token|XMLHttpRequest|sendBeacon|navigator\.credentials/.test(cekirdek), 'çerez/kimlik okuma veya dışarı veri gönderme olmamalı');
  assert.ok(!/https?:\/\/(?!earsivportal(test)?\.efatura\.gov\.tr)[a-z0-9.-]+\.[a-z]{2,}/i.test(cekirdek.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), 'eklenti GİB dışında bir adrese istek atmamalı');
});

await bitir('guvenlik');
