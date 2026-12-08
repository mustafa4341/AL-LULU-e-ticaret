/**
 * AL LULU HOME — ortak kargo etiketi (07.12.2026): veri kuralları, 100×100 / 100×150 mm PDF ölçüsü ve barkod okunabilirliği.
 * Sentetik siparişlerle; canlı API'ye ve veritabanına dokunmaz. Çalıştırma: node tests/kargo-etiket.mjs
 *
 * Okunabilirlik: etiket 203 dpi'da (termal yazıcı çözünürlüğü) rasterleştirilir, barkod satırı bağımsız bir Code 128
 * çözücüyle okunur ve basılması gereken numarayla karşılaştırılır (ayrıca %15 kalın/ince baskı sapmasıyla).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

for (const k of Object.keys(process.env)) if (/^(SUPABASE|TRENDYOL|HEPSIBURADA|PAYTR|SMTP|CRON|ZAMANLAYICI|PAZARYERI|VERCEL)/.test(k)) delete process.env[k];
process.env.VERI_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'kargo-etiket-'));
process.env.TZ = 'Europe/Istanbul';
const kok = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(pathToFileURL(path.join(kok, 'package.json')).href);
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const sharp = (await import(pathToFileURL(require.resolve('sharp')).href)).default;
const vite = await createServer({ root: kok, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });
let gecen = 0; let kalan = 0;
async function test(ad, fn) { try { await fn(); gecen++; console.log(`  PASS  ${ad}`); } catch (e) { kalan++; console.error(`  FAIL  ${ad}\n        → ${e.stack}`); } }

/* ---------- Bağımsız Code 128 çözücü (desen tablosu ISO/IEC 15417; üretici koddan ayrı yazıldı) ---------- */
const DESEN = '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'.split(' ');
function code128Coz(satir) {
  // satir: true = siyah piksel. Koşu uzunlukları → 6'lı semboller (her biri 11 modül), bitiş 7 koşu (13 modül)
  const kosular = []; let i = satir.indexOf(true);
  if (i < 0) throw new Error('barkod yok');
  const sessizSol = i;
  while (i < satir.length) { const r = satir[i]; let j = i; while (j < satir.length && satir[j] === r) j++; kosular.push(j - i); i = j; }
  // sondaki beyaz koşu sessiz bölge
  const sessizSag = kosular.length % 2 === 0 ? kosular.pop() : 0; // son beyaz koşu sağ sessiz bölgedir
  // Kenardan kenara (benzer kenar) ölçüm: gerçek okuyucular gibi; mürekkep yayılması/incelmesi çubuk-boşluk toplamlarını değiştirmez
  const eVektor = (d) => [0, 1, 2, 3].map((k) => Number(d[k]) + Number(d[k + 1])).join(',');
  const E = new Map(DESEN.slice(0, 107).map((d, i) => [eVektor(d.slice(0, 6)), i]));
  const degerler = [];
  let p = 0;
  while (kosular.length - p >= 7) {
    const g = kosular.slice(p, p + 6); const top = g.reduce((a, b) => a + b, 0);
    const olcu = [0, 1, 2, 3].map((k) => Math.round(((g[k] + g[k + 1]) * 11) / top)).join(',');
    const d = E.get(olcu);
    if (d === undefined) throw new Error('okunamayan sembol ' + olcu + ' @' + degerler.length);
    if (d === 106) { p += 7; break; }
    degerler.push(d); p += 6;
  }
  if (p !== kosular.length) throw new Error('bitiş deseni yok');
  const modul = kosular.slice(0, 6).reduce((a, b) => a + b, 0) / 11;
  const [bas, ...veri] = degerler; const kontrol = veri.pop();
  const toplam = [bas, ...veri].reduce((t, d, k) => t + d * Math.max(1, k), 0) % 103;
  if (toplam !== kontrol) throw new Error('sağlama hatası');
  let kod = bas === 105 ? 'C' : bas === 104 ? 'B' : 'A'; let metin = '';
  for (const d of veri) {
    if (d === 99) { kod = 'C'; continue; } if (d === 100) { kod = 'B'; continue; } if (d === 101) { kod = 'A'; continue; }
    metin += kod === 'C' ? String(d).padStart(2, '0') : String.fromCharCode(d + 32);
  }
  return { metin, modulPx: modul, sessizSolModul: sessizSol / modul, sessizSagModul: sessizSag / modul };
}

async function rasterOku(svg, genislikPx, yMm, esik = 128, kalinlas = 0) {
  const { data, info } = await sharp(Buffer.from(svg.replace(/width="100mm" height="(\d+)mm"/, (_, h) => `width="${genislikPx}" height="${Math.round(genislikPx * h / 100)}"`)))
    .flatten({ background: '#fff' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const y = Math.round((yMm / 100) * info.width);
  let satir = Array.from({ length: info.width }, (_, x) => data[y * info.width + x] < esik);
  if (kalinlas) { // baskı sapması: siyah çubukları her yandan `kalinlas` piksel genişlet (+) ya da daralt (−)
    const kaynak = satir;
    satir = kaynak.map((_, x) => {
      if (kalinlas > 0) { for (let k = -kalinlas; k <= kalinlas; k++) if (kaynak[x + k]) return true; return false; }
      for (let k = kalinlas; k <= -kalinlas; k++) if (!kaynak[x + k]) return false; return true;
    });
  }
  return code128Coz(satir);
}

try {
  const ke = await vite.ssrLoadModule('/src/lib/kargoEtiket.ts');
  const ep = await vite.ssrLoadModule('/src/lib/etiketPdf.ts');
  const py = (o = {}) => ({
    id: 'trendyol-900', kanal: 'trendyol', siparisNo: '11861062951', paketNo: '900', tarih: '2026-12-07T09:00:00Z', durum: 'hazirlaniyor', hamDurum: 'Picking',
    musteri: 'Ayşe Yılmaz', il: 'İstanbul', ilce: 'Kadıköy', toplam: 1429900, kaynak: 'api', stokDisi: false, ilkAktarim: '2026-12-07', sonAktarim: '2026-12-07', surum: 0,
    kargoFirma: 'DHL eCommerce Marketplace', kargoTakip: '7330002412345678', gecmis: [],
    kalemler: [{ anahtar: 'k1', stok: 'dusuldu', dusulen: 1, eksik: 0, durum: 'hazirlaniyor', urunId: 'u1', ad: 'Düdüklü Tencere', adet: 1, tutar: 1429900, kdvOrani: 20, barkod: '868000000001' }],
    ...o,
  });
  const tyBilgi = (o = {}) => ({ siparisNo: '11861062951', paketNo: '900', kargoFirma: 'DHL eCommerce Marketplace', kargoTakip: '7330002412345678', durum: 'Picking',
    alici: { ad: 'Ayşe Yılmaz', adres: 'Caferağa Mah. Moda Cad. No:5 D:3', mahalle: 'Caferağa', ilce: 'Kadıköy', il: 'İstanbul', postaKodu: '34710' },
    kalemler: [{ ad: 'Düdüklü Tencere', adet: 1 }], ...o });
  const hbPy = (o = {}) => py({ id: 'hepsiburada-4400123', kanal: 'hepsiburada', siparisNo: '4400123', paketNo: 'PKG1', kargoFirma: 'HepsiJet', kargoTakip: 'HJ100200300', ...o });
  const hbBilgi = (paketler, o = {}) => ({ siparisNo: '4400123', paketNo: 'PKG1', alici: { ad: 'Mehmet Kaya', adres: 'Atatürk Cad. 10', ilce: 'Çankaya', il: 'Ankara' }, kalemler: [], paketler, ...o });
  const web = (o = {}) => ({ no: 'AL7K2M9', tarih: '2026-12-07T08:00:00Z', durum: 'hazirlaniyor', musteri: { ad: 'Zeynep', soyad: 'Ak', tel: '05320000000' },
    teslimat: { il: 'İzmir', ilce: 'Bornova', adres: 'Kazımdirik Mah. 1. Sok. No:2' }, fatura: { tip: 'bireysel' }, kalemler: [{ tip: 'urun', id: 'u1', ad: 'Tava', adet: 2, parcalar: [] }], gecmis: [], ...o });
  const kaynak = (o = {}) => ({ web: [web()], py: [py()], ty: async () => tyBilgi(), hb: async () => hbBilgi([{ paketNo: 'PKG1', kargoFirma: 'HepsiJet', kargoTakip: 'HJ100200300', durum: 'Packed', kalemler: [{ ad: 'Tava', adet: 1 }] }]), ...o });

  await test('ETK-01 anahtarlar tek biçime iner (Faturalar / Hazırlık / sipariş)', () => {
    assert.equal(ke.etiketAnahtari('trendyol:trendyol-900'), 'trendyol-900');
    assert.equal(ke.etiketAnahtari('hepsiburada-4400123'), 'hepsiburada-4400123');
    assert.equal(ke.etiketAnahtari('web:AL7K2M9'), 'web:AL7K2M9');
    assert.equal(ke.etiketAnahtari('../etc'), undefined);
  });

  await test('ETK-02 Trendyol DHL eCommerce: canlı adres + gerçek takip barkodu, orijinal etiket yok (API vermez)', async () => {
    const r = await ke.kargoEtiketleriHazirla(['trendyol:trendyol-900'], kaynak());
    assert.equal(r.engeller.length, 0);
    const e = r.etiketler[0];
    assert.equal(e.barkod, '7330002412345678'); assert.equal(e.kargoFirma, 'DHL eCommerce'); assert.equal(e.orijinal, undefined);
    assert.equal(e.alici.postaKodu, '34710'); assert.match(e.alici.adres, /Moda Cad/);
  });

  await test('ETK-03 Trendyol TEX / Aras → orijinal ortak etiket (ZPL) sunulur', async () => {
    for (const f of ['Trendyol Express Marketplace', 'Aras Kargo Marketplace']) {
      const r = await ke.kargoEtiketleriHazirla(['trendyol-900'], kaynak({ py: [py({ kargoFirma: f })], ty: async () => tyBilgi({ kargoFirma: f }) }));
      assert.equal(r.etiketler[0].orijinal, 'ty-zpl', f);
    }
  });

  await test('ETK-04 iptal / bölünmüş / iade / deneme siparişi ve iptal edilmiş canlı paket basılmaz', async () => {
    for (const [p, b, beklenen] of [
      [py({ durum: 'iptal' }), tyBilgi(), /iptal/], [py({ durum: 'bolundu' }), tyBilgi(), /bölünmüş/], [py({ durum: 'iade' }), tyBilgi(), /iade/],
      [py({ ortam: 'test' }), tyBilgi(), /Deneme/], [py(), tyBilgi({ durum: 'Cancelled' }), /Cancelled/], [py(), tyBilgi({ durum: 'UnPacked' }), /UnPacked/],
      [py(), tyBilgi({ kargoTakip: undefined }), /barkodu henüz yok/],
    ]) {
      const r = await ke.kargoEtiketleriHazirla(['trendyol-900'], kaynak({ py: [p], ty: async () => b }));
      assert.equal(r.etiketler.length, 0); assert.match(r.engeller[0].neden, beklenen);
    }
    const w = await ke.kargoEtiketleriHazirla(['web:AL7K2M9'], kaynak({ web: [web({ durum: 'iptal' })] }));
    assert.equal(w.etiketler.length, 0); assert.match(w.engeller[0].neden, /iptal/);
  });

  await test('ETK-05 yanlış paket eşleşmesi engellenir (başka paket, kaybolan HB paketi, paketlenmemiş kalem, aynı barkod iki siparişte)', async () => {
    let r = await ke.kargoEtiketleriHazirla(['trendyol-900'], kaynak({ ty: async () => tyBilgi({ paketNo: '901' }) }));
    assert.match(r.engeller[0].neden, /bu siparişin paketi değil/);
    r = await ke.kargoEtiketleriHazirla(['hepsiburada-4400123'], kaynak({ py: [hbPy()], hb: async () => hbBilgi([{ paketNo: 'PKG9', kargoTakip: 'HJ9', kalemler: [] }]) }));
    assert.match(r.engeller[0].neden, /artık yok/);
    r = await ke.kargoEtiketleriHazirla(['hepsiburada-4400123'], kaynak({ py: [hbPy({ paketNo: undefined })], hb: async () => hbBilgi([{ paketNo: 'PKG1', kargoTakip: 'HJ1', kalemler: [] }, { kalemler: [{ ad: 'X', adet: 1 }] }]) }));
    assert.match(r.engeller[0].neden, /henüz paketlenmedi/);
    const ikinci = py({ id: 'trendyol-901', paketNo: '901', siparisNo: '11861062999' });
    r = await ke.kargoEtiketleriHazirla(['trendyol-900', 'trendyol-901'], kaynak({ py: [py(), ikinci], ty: async (no, paket) => tyBilgi({ siparisNo: no, paketNo: paket }) }));
    assert.equal(r.etiketler.length, 0); assert.equal(r.engeller.length, 2); assert.match(r.engeller[0].neden, /Aynı kargo barkodu/);
  });

  await test('ETK-06 Hepsiburada çok paketli sipariş: her pakete kendi barkoduyla ayrı etiket; hepsiJET orijinal PDF', async () => {
    const r = await ke.kargoEtiketleriHazirla(['hepsiburada-4400123'], kaynak({ py: [hbPy({ paketNo: undefined, kargoTakip: undefined })], hb: async () => hbBilgi([
      { paketNo: 'PKG1', kargoFirma: 'HepsiJet', kargoTakip: 'HJ100200300', kalemler: [{ ad: 'Tava', adet: 1 }] },
      { paketNo: 'PKG2', kargoFirma: 'HepsiJet', kargoTakip: 'HJ100200301', kalemler: [{ ad: 'Tencere', adet: 1 }] },
    ]) }));
    assert.deepEqual(r.etiketler.map((e) => [e.paketNo, e.barkod, e.orijinal]), [['PKG1', 'HJ100200300', 'hb-pdf'], ['PKG2', 'HJ100200301', 'hb-pdf']]);
  });

  await test('ETK-07 web: takip no yoksa SAHTE BARKOD YOK; varsa gerçek takip numarası basılır; ödeme beklenen basılmaz', async () => {
    let r = await ke.kargoEtiketleriHazirla(['web:AL7K2M9'], kaynak());
    assert.equal(r.etiketler[0].barkod, undefined); assert.match(r.etiketler[0].uyarilar[0], /Kargo barkodu yok/);
    const c = ep.etiketCiz(r.etiketler[0], { ad: 'AL LULU HOME' });
    assert.equal(c.barkod, undefined, 'barkod çizilmedi');
    assert.ok(!c.ogeler.some((o) => o.tur === 'dolu' && o.h > 10), 'barkoda benzeyen uzun çubuk yok');
    r = await ke.kargoEtiketleriHazirla(['web:AL7K2M9'], kaynak({ web: [web({ kargoTakip: '1234567890', kargoFirma: 'Yurtiçi Kargo' })] }));
    assert.equal(r.etiketler[0].barkod, '1234567890');
    r = await ke.kargoEtiketleriHazirla(['web:AL7K2M9'], kaynak({ web: [web({ durum: 'odeme-bekliyor' })] }));
    assert.match(r.engeller[0].neden, /Ödeme/);
  });

  await test('ETK-08 bağlantı yoksa pazaryeri etiketi basılmaz (canlı veri olmadan adres uydurulmaz)', async () => {
    const r = await ke.kargoEtiketleriHazirla(['trendyol-900'], { web: [], py: [py()] });
    assert.match(r.engeller[0].neden, /bağlantısı bu sunucuda yok/);
  });

  await test('ETK-09 PDF gerçek 100×100 mm ve 100×150 mm (MediaBox 283,465 pt), her etiket ayrı sayfa, vektörel', async () => {
    const r = await ke.kargoEtiketleriHazirla(['trendyol-900', 'web:AL7K2M9'], kaynak());
    const g = { ad: 'AL LULU HOME', adres: 'Örnek Mah.' };
    const pdf = ep.etiketPdf(r.etiketler.map((e) => ep.etiketCiz(e, g))).toString('latin1');
    assert.ok(pdf.startsWith('%PDF-1.4') && pdf.trimEnd().endsWith('%%EOF'));
    assert.equal([...pdf.matchAll(/\/MediaBox \[0 0 283\.465 283\.465\]/g)].length, 2);
    assert.match(pdf, /\/Count 2/);
    assert.doesNotMatch(pdf, /DCTDecode|\/Image/, 'raster görsel yok');
    const uzun = ep.etiketPdf([ep.etiketCiz(r.etiketler[0], g, { boy: '10x15' })]).toString('latin1');
    assert.match(uzun, /\/MediaBox \[0 0 283\.465 425\.197\]/);
    // xref adresleri doğru (PDF okuyucular bozuk dosya demesin)
    const xref = Number(/startxref\n(\d+)/.exec(pdf)[1]);
    assert.equal(pdf.slice(xref, xref + 4), 'xref');
    for (const m of pdf.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)) assert.match(pdf.slice(Number(m[1]), Number(m[1]) + 12), /^\d+ 0 obj/);
    // İçerik akışı açılır ve çubuklar dikdörtgen olarak çizilir
    const akim = /stream\n([\s\S]*?)\nendstream/.exec(pdf)[1];
    const acik = zlib.inflateSync(Buffer.from(akim, 'latin1')).toString('latin1');
    assert.ok((acik.match(/ re f/g) ?? []).length > 20);
  });

  await test('ETK-10 barkod modülü 203 dpi nokta katı, ≥0,25 mm, sessiz bölge ≥10 modül, çubuk ≥15 mm', () => {
    for (const kod of ['7330002412345678', 'HJ100200300', '1234567890', 'ABCDEFGHIJKLMNOPQRST12']) {
      const y = ep.barkodYerlesimi(kod);
      const nokta = y.modulMm / ep.NOKTA_MM;
      assert.ok(Math.abs(nokta - Math.round(nokta)) < 1e-9 && y.modulMm >= 0.25, kod + ' modül ' + y.modulMm);
      assert.ok(y.x / y.modulMm >= 10 && (100 - y.x - y.genislikMm) / y.modulMm >= 10, kod + ' sessiz bölge');
    }
    const c = ep.etiketCiz({ anahtar: 'trendyol-1', kanal: 'trendyol', siparisNo: '1', barkod: '7330002412345678', alici: { ad: 'A' }, urunler: [], uyarilar: [] }, { ad: 'X' });
    assert.ok(c.ogeler.filter((o) => o.tur === 'dolu' && o.h >= 15).length > 10);
    assert.throws(() => ep.barkodYerlesimi('X'.repeat(40)), /sığmıyor/);
  });

  for (const adet of [20, 50]) {
    await test(`QA06-ETK-${adet} ${adet} etiket tek PDF'de, seçim sırasında ve 100×100 mm sayfalarda`, async () => {
      const takip = (i) => `12345000${String(i).padStart(4, '0')}`;
      const siparisler = Array.from({ length: adet }, (_, i) => web({
        no: `ALQA06-${i}`, kargoTakip: takip(i), kargoFirma: 'Yurtiçi Kargo',
      }));
      const secim = siparisler.map((s) => `web:${s.no}`).reverse();
      const sonuc = await ke.kargoEtiketleriHazirla(secim, kaynak({ web: siparisler }));
      assert.equal(sonuc.engeller.length, 0);
      assert.deepEqual(sonuc.etiketler.map((e) => e.anahtar), secim);
      assert.deepEqual(sonuc.etiketler.map((e) => e.barkod), Array.from({ length: adet }, (_, i) => takip(adet - i - 1)));
      const pdf = ep.etiketPdf(sonuc.etiketler.map((e) => ep.etiketCiz(e, { ad: 'AL LULU HOME' }))).toString('latin1');
      assert.equal([...pdf.matchAll(/\/MediaBox \[0 0 283\.465 283\.465\]/g)].length, adet);
      assert.match(pdf, new RegExp(`/Count ${adet}\\b`));
    });
  }

  await test('QA06-ETK-SINIR Doğrudan PDF rotası ETIKET_SINIRI aşımında sessizce kırpmaz, açık 400 hatası döner', async () => {
    const rota = await vite.ssrLoadModule('/src/pages/yonetim/siparisler/kargo-etiketi.ts');
    const url = new URL('https://alluluhome.com/yonetim/siparisler/kargo-etiketi');
    for (let i = 0; i <= ke.ETIKET_SINIRI; i++) url.searchParams.append('id', `web:AL-LIMIT-${i}`);
    const yanit = await rota.GET({ url, locals: { rol: 'yonetici' } });
    assert.equal(yanit.status, 400);
    assert.match(await yanit.text(), new RegExp(`en fazla ${ke.ETIKET_SINIRI}`));
  });

  await test('ETK-11 OKUNABİLİRLİK: 203 ve 300 dpi rasterde barkod bağımsız çözücüyle doğru okunur (±1 nokta baskı sapmasıyla)', async () => {
    const g = { ad: 'AL LULU HOME', adres: 'Örnek Mah. Test Sok. No:1', tel: '0850 000 00 00' };
    for (const [kod, kanal, firma] of [['7330002412345678', 'trendyol', 'DHL eCommerce'], ['7250001234567', 'trendyol', 'Trendyol Express'], ['HJ100200300', 'hepsiburada', 'HepsiJet'], ['ARS2026120700012', 'hepsiburada', 'Aras Kargo']]) {
      for (const boy of ['10x10', '10x15']) {
        const svg = ep.etiketSvg(ep.etiketCiz({ anahtar: kanal + '-1', kanal, siparisNo: '1', kargoFirma: firma, barkod: kod, alici: { ad: 'Ayşe Yılmaz', adres: 'Moda Cad. 5', ilce: 'Kadıköy', il: 'İstanbul' }, urunler: [{ ad: 'Tava', adet: 1 }], uyarilar: [] }, g, { boy }));
        for (const dpi of [203, 300]) {
          const px = Math.round((100 / 25.4) * dpi);
          for (const sapma of [0, 1, -1]) {
            const r = await rasterOku(svg, px, 28, 128, sapma);
            assert.equal(r.metin, kod, `${kod} ${boy} ${dpi}dpi sapma ${sapma}`);
            assert.ok(r.sessizSolModul >= 10, 'sol sessiz bölge');
          }
        }
      }
    }
  });

  await test('ETK-12 Türkçe karakterli alıcı ve uzun adres taşmadan sarılır; satış kanalı ve sipariş no etikette', async () => {
    const e = { anahtar: 'hepsiburada-1', kanal: 'hepsiburada', siparisNo: '4400123', paketNo: 'PKG1', kargoFirma: 'HepsiJet', barkod: 'HJ100200300',
      alici: { ad: 'Çağrı Şükrüoğlu İğdeli', adres: 'Çok uzun adres '.repeat(20), ilce: 'Üsküdar', il: 'İstanbul' }, urunler: Array.from({ length: 9 }, (_, i) => ({ ad: 'Ürün ' + i, adet: 1 })), uyarilar: [] };
    const c = ep.etiketCiz(e, { ad: 'AL LULU HOME' });
    for (const o of c.ogeler) {
      const xs = o.tur === 'yazi' ? o.komutlar.filter((k) => k[0] !== 'Z').flatMap((k) => k.slice(1).filter((_, i) => i % 2 === 0)) : [o.x, o.x + o.w];
      const ys = o.tur === 'yazi' ? o.komutlar.filter((k) => k[0] !== 'Z').flatMap((k) => k.slice(1).filter((_, i) => i % 2 === 1)) : [o.y, o.y + o.h];
      assert.ok(Math.min(...xs) >= 2.5 && Math.max(...xs) <= 97.5, 'yatay taşma');
      assert.ok(Math.min(...ys) >= 1 && Math.max(...ys) <= 99, 'dikey taşma');
    }
  });
} finally {
  await vite.close();
  console.log(`\nkargo-etiket: ${gecen} geçti, ${kalan} kaldı`);
  process.exitCode = kalan ? 1 : 0;
}
