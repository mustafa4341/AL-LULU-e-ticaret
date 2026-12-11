/**
 * AL LULU HOME — Ön muhasebe testleri (alış faturası, parti maliyeti, cari, tahsilat, çetele, gün kapanışı, KDV, roller).
 * İzole çalışır: bağlantı ayarları yüklenmez, test kayıtları geçici dizine yazılır.
 * Çalıştırma: node tests/on-muhasebe.mjs
 */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

for (const k of Object.keys(process.env)) {
  if (/^(SUPABASE|TRENDYOL|HEPSIBURADA|PAYTR|SMTP|CRON|ZAMANLAYICI|PAZARYERI|YONETIM|OTURUM|MUHASEBECI)_/.test(k)) delete process.env[k];
}
// Yalnız bu test için geçici değerler (gerçek parola değildir)
process.env.YONETIM_PAROLA = 'test-yonetici-parolasi-1';
process.env.MUHASEBECI_PAROLA = 'test-muhasebeci-parolasi';
process.env.OTURUM_GIZLI = 'x'.repeat(40);
process.env.VERI_KLASORU = mkdtempSync(path.join(os.tmpdir(), 'al-lulu-on-muhasebe-'));

const repoKoku = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(pathToFileURL(path.join(repoKoku, 'package.json')).href);
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const vite = await createServer({ root: repoKoku, envFile: false, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });

let gecen = 0;
let kalan = 0;
async function test(ad, fn) {
  try { await fn(); gecen++; console.log(`  PASS  ${ad}`); } catch (e) { kalan++; console.error(`  FAIL  ${ad}\n        → ${e.stack}`); }
}

try {
  const F = await vite.ssrLoadModule('/src/lib/finans.ts');
  const D = await vite.ssrLoadModule('/src/lib/satisDefteri.ts');
  const O = await vite.ssrLoadModule('/src/lib/onMuhasebe.ts');
  const depo = await vite.ssrLoadModule('/src/lib/finansDepo.ts');
  const tarife = await vite.ssrLoadModule('/src/lib/hepsiburadaTarife.ts');
  const kanalFiyat = await vite.ssrLoadModule('/src/lib/kanalFiyat.ts');
  const tyFinans = await vite.ssrLoadModule('/src/lib/trendyolFinans.ts');
  const oturum = await vite.ssrLoadModule('/src/lib/oturum.ts');
  const disari = await vite.ssrLoadModule('/src/lib/finansDisari.ts');

  const U1 = '11111111-1111-4111-8111-111111111111';
  const U2 = '22222222-2222-4222-8222-222222222222';
  const magaza = { urunler: [
    { id: 'u1', marka: 'Fissler', kisaAd: 'Düdüklü Tencere', kategoriler: [], sku: 'FIS-1', stok: 4, durum: 'yayinda' },
    { id: 'u2', marka: 'Tefal', kisaAd: 'Tava', kategoriler: [], sku: 'TEF-2', stok: 0, durum: 'yayinda' },
  ], setler: [] };
  const finansYap = (ek = {}) => F.FinansSema.parse({
    belgeler: [], giderler: [], trendyol: [], olaylar: [],
    maliyetGecmisi: {
      u1: [{ an: '2026-01-01T00:00:00Z', maliyet: 791667 }],
      u2: [{ an: '2026-01-01T00:00:00Z', maliyet: 100000 }],
    },
    hbUrunler: { u1: { kategori: 'elle', desi: 3, kdv: 20, maliyet: 791667 }, u2: { kategori: 'elle', desi: 2, kdv: 20, maliyet: 100000 } },
    tedarikciler: [{ id: U1, ad: 'İthalatçı A', olusturma: '2026-11-01T00:00:00Z' }],
    ...ek,
  });
  // Sipariş aktarımında kaleme sabitlenen satış anı Trendyol komisyonu (gerçekte API lines[].commission'dan gelir).
  // `komisyonBp: undefined` verilen kalemde oran kayıtlı değildir (QA-01 P0-02 senaryosu).
  const SATIS_ANI_ORAN = { u1: 360, u2: 1200 };
  const ty = (siparisNo, tarih, kalemler, durum = 'teslim-edildi', ek = {}) => ({
    id: 'ty-' + siparisNo + (ek.paketNo ?? ''), kanal: 'trendyol', siparisNo, tarih, durum, hamDurum: '', toplam: kalemler.reduce((t, k) => t + k.tutar, 0),
    kalemler: kalemler.map((k, i) => ({
      anahtar: 'k' + i, stok: 'dusuldu', dusulen: k.adet, eksik: 0, durum: k.durum ?? durum,
      ...(!('komisyonBp' in k) && SATIS_ANI_ORAN[k.urunId] !== undefined ? { komisyonBp: SATIS_ANI_ORAN[k.urunId], komisyonKaynagi: 'kanal' } : {}),
      ...k,
    })),
    kaynak: 'api', stokDisi: false, ilkAktarim: tarih, sonAktarim: tarih, gecmis: [], ...ek,
  });
  const defter = (finans, ek) => D.satisDefteri({ webSiparisleri: [], pazaryeriSiparisleri: [], magaza, finans, kanalDurumuBul: () => 'canli', ...ek });
  const envanter = { kanallar: { trendyol: { urunler: { u1: { komisyonBp: 360 }, u2: { komisyonBp: 1200 } }, ilanlar: {} }, hepsiburada: { urunler: {}, ilanlar: {} } } };
  const gider = (id, tarih, kategori, tutar, kdv) => ({ id, tarih, kategori, tutar, not: '', olusturma: '', ...(kdv !== undefined ? { kdv } : {}) });
  const faturaEki = { ad: 'test-belge.pdf', tur: 'application/pdf', boyut: 1 };

  // ───────── Kupon, iade, tekrar eşitleme ─────────
  await test('T4 Ortak finansmanlı kupon: 600 TL satıcı + 400 TL platform → satıcı geliri 12.900 TL', () => {
    const d = defter(finansYap(), { envanter, pazaryeriSiparisleri: [ty('4', '2026-11-10T09:00:00Z', [{ urunId: 'u1', ad: 'T', adet: 1, tutar: 1250000, saticiIndirimi: 60000, kanalIndirimi: 40000 }])] });
    assert.equal(d[0].musteriOdedigi, 1250000);
    assert.equal(d[0].saticiGeliri, 1290000);
    assert.equal(d[0].kdvHaricGelir, 1075000);
  });

  await test('T3 Tamamı platform kuponu satıcı gideri sayılmaz: kâr kuponsuz satışla aynı', () => {
    const f = finansYap();
    const kuponlu = defter(f, { envanter, pazaryeriSiparisleri: [ty('3a', '2026-11-10T09:00:00Z', [{ urunId: 'u1', ad: 'T', adet: 1, tutar: 1250000, kanalIndirimi: 100000 }])] });
    const duz = defter(f, { envanter, pazaryeriSiparisleri: [ty('3b', '2026-11-10T09:00:00Z', [{ urunId: 'u1', ad: 'T', adet: 1, tutar: 1350000 }])] });
    assert.equal(kuponlu[0].netKar, duz[0].netKar);
  });

  await test('T6 Kısmi iade: iade edilen kalem satışa ve maliyete girmez', () => {
    const d = defter(finansYap(), { envanter, pazaryeriSiparisleri: [ty('6', '2026-11-10T09:00:00Z', [
      { urunId: 'u1', ad: 'Tencere', adet: 1, tutar: 1350000 },
      { urunId: 'u2', ad: 'Tava', adet: 1, tutar: 150000, durum: 'iade' },
    ])] });
    assert.equal(d.length, 1);
    assert.equal(d[0].urunId, 'u1');
    assert.equal(d[0].maliyet, 791667);
  });

  await test('T7 Aynı sipariş 10 kez gelse de tek satış', () => {
    const s = ty('7', '2026-11-10T09:00:00Z', [{ urunId: 'u1', ad: 'T', adet: 1, tutar: 1350000 }]);
    const d = defter(finansYap(), { envanter, pazaryeriSiparisleri: Array.from({ length: 10 }, () => structuredClone(s)) });
    assert.equal(d.length, 1);
    assert.equal(D.defterToplami(d).musteriOdedigi, 1350000);
  });

  await test('Çok paketli siparişte ekstre paketlere bölünür, iki kez yazılmaz', () => {
    const f = finansYap({ trendyol: [{ id: 'TY-8', tarih: '2026-11-10', brut: 1500000, indirim: 0, iade: 0, komisyon: 54000, hizmet: 0, kargo: 24000, diger: 0, stopaj: 12500 }] });
    const d = defter(f, { pazaryeriSiparisleri: [
      ty('8', '2026-11-10T09:00:00Z', [{ urunId: 'u1', ad: 'T', adet: 1, tutar: 1350000 }], 'teslim-edildi', { paketNo: 'P1' }),
      ty('8', '2026-11-10T09:00:00Z', [{ urunId: 'u2', ad: 'Tava', adet: 1, tutar: 150000 }], 'teslim-edildi', { paketNo: 'P2' }),
    ] });
    assert.equal(d.length, 2);
    assert.equal(d[0].komisyon + d[1].komisyon, 54000);
    assert.equal(d[0].kargo + d[1].kargo, 24000);
  });

  await test('T12 Ekstre sonradan gelince kâr kesinleşir; satış fiyatı ve maliyet (satış anı) değişmez', () => {
    const s = ty('12', '2026-11-10T09:00:00Z', [{ urunId: 'u1', ad: 'T', adet: 1, tutar: 1350000 }]);
    const once = defter(finansYap(), { envanter, pazaryeriSiparisleri: [s] })[0];
    const sonra = defter(finansYap({ trendyol: [{ id: 'TY-12', tarih: '2026-11-15', brut: 1350000, indirim: 0, iade: 0, komisyon: 48600, hizmet: 1200, kargo: 12000, diger: 0, stopaj: 11250 }] }),
      { envanter, pazaryeriSiparisleri: [s] })[0];
    assert.equal(once.durum, 'tahmini');
    assert.equal(sonra.durum, 'kesin');
    assert.equal(sonra.musteriOdedigi, once.musteriOdedigi);
    assert.equal(sonra.maliyet, once.maliyet);
    assert.equal(sonra.netKar, 281833);
    assert.equal(s.kalemler[0].tutar, 1350000, 'sipariş kaydı değişmedi');
  });

  await test('T10 Komisyonun KDV dahil (Trendyol) / hariç (Hepsiburada) olması doğru sonuç verir', () => {
    const ortak = { fiyat: 1350000, oranBp: 360, urunKdv: 20, desi: 3, kargoFirmasi: 'aras', islemBedeli: 0, hizmetBedeli: 0, stopajBp: 100 };
    const dahil = tarife.satisHesabi({ ...ortak, komisyonKdvDahil: true });
    const haric = tarife.satisHesabi({ ...ortak, komisyonKdvDahil: false });
    assert.deepEqual([dahil.kalemler[0].net, dahil.kalemler[0].kdv], [40500, 8100]);
    assert.deepEqual([haric.kalemler[0].net, haric.kalemler[0].kdv], [48600, 9720]);
  });

  // ───────── Alış faturası ve parti maliyeti ─────────
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>ITH2026000123</cbc:ID><cbc:UUID>8f0e3a1c-1111-2222-3333-444455556666</cbc:UUID><cbc:IssueDate>2026-11-20</cbc:IssueDate>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">1234567890</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>İthalatçı A &amp; Ortakları</cbc:Name></cac:PartyName></cac:Party></cac:AccountingSupplierParty>
  <cac:PaymentMeans><cbc:PaymentDueDate>2026-12-20</cbc:PaymentDueDate></cac:PaymentMeans>
  <cac:TaxTotal><cbc:TaxAmount currencyID="TRY">18550.02</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="TRY">92750.06</cbc:TaxExclusiveAmount><cbc:PayableAmount currencyID="TRY">111300.08</cbc:PayableAmount></cac:LegalMonetaryTotal>
  <cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="C62">10</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="TRY">92750.06</cbc:LineExtensionAmount>
    <cac:TaxTotal><cac:TaxSubtotal><cbc:TaxAmount currencyID="TRY">18550.02</cbc:TaxAmount><cbc:Percent>20</cbc:Percent></cac:TaxSubtotal></cac:TaxTotal>
    <cac:Item><cbc:Name>Fissler Düdüklü Tencere 6L</cbc:Name><cac:SellersItemIdentification><cbc:ID>FIS-1</cbc:ID></cac:SellersItemIdentification></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="TRY">9275.006</cbc:PriceAmount></cac:Price></cac:InvoiceLine>
</Invoice>`;

  await test('e-Fatura XML: 111.300,08 TL / 18.550,02 TL KDV doğru ayrışır, ürün SKU ile eşleşir', () => {
    const u = O.ublOku(xml);
    assert.equal(u.no, 'ITH2026000123');
    assert.equal(u.ettn, '8f0e3a1c-1111-2222-3333-444455556666');
    assert.equal(u.tarih, '2026-11-20');
    assert.equal(u.vade, '2026-12-20');
    assert.equal(u.tedarikciAdi, 'İthalatçı A & Ortakları');
    assert.equal(u.vkn, '1234567890');
    assert.deepEqual([u.matrah, u.kdv, u.toplam], [9275006, 1855002, 11130008]);
    assert.equal(u.kalemler[0].adet, 10);
    assert.equal(O.urunEslestir(magaza, u.kalemler[0]), 'u1');
    const top = O.alisToplamla(u.kalemler.map((k) => ({ ...k, birimNet: k.birimNet })));
    assert.ok(Math.abs(top.toplam - u.toplam) <= 100, 'kalem toplamı XML toplamıyla en fazla 1 TL farklı');
    assert.throws(() => O.ublOku('<html>değil</html>'));
  });

  await test('Alış XML’i açık KDV oranını okur; eksik veya başka vergiye ait oranı kullanmaz', () => {
    const satirOrani = '<cbc:Percent>20</cbc:Percent>';
    const xmlOran = (oran) => xml.replace(satirOrani, `<cbc:Percent>${oran}</cbc:Percent>`);
    const vergi = (oran, kod) => `<cac:TaxSubtotal><cbc:Percent>${oran}</cbc:Percent><cac:TaxCategory><cac:TaxScheme><cbc:TaxTypeCode>${kod}</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>`;
    const farkliVergiler = xml.replace(
      /<cac:TaxTotal><cac:TaxSubtotal>.*?<\/cac:TaxTotal>/,
      '<cac:TaxTotal>' + vergi(20, '0071') + vergi(10, '0015') + '</cac:TaxTotal>',
    );
    assert.equal(O.ublOku(farkliVergiler).kalemler[0].kdvOrani, 10);
    assert.equal(O.ublOku(xmlOran(0)).kalemler[0].kdvOrani, 0);
    assert.equal(O.ublOku(xmlOran(18)).kalemler[0].kdvOrani, 18);
    assert.throws(() => O.ublOku(xml.replace(satirOrani, '')), /1\. kalemin KDV oranı doğrulanamadı/);
    assert.throws(() => O.ublOku(xmlOran(21)), /KDV oranı doğrulanamadı/);
    assert.throws(() => O.ublOku(farkliVergiler.replace(vergi(10, '0015'), '')), /KDV oranı doğrulanamadı/);
    assert.throws(() => O.ublOku(farkliVergiler.replace(vergi(20, '0071'), vergi(20, '0015'))), /KDV oranı doğrulanamadı/);
  });

  await test('T8 Aynı alış faturası (aynı no ya da ETTN) ikinci kez kaydedilmez', () => {
    const f = finansYap({ alisFaturalari: [{ id: U2, tedarikciId: U1, no: 'A-1', tarih: '2026-11-20', ettn: 'ABC', kalemler: [{ ad: 'x', adet: 1, birimNet: 100, kdvOrani: 20, kdv: 20, toplamNet: 100 }], matrah: 100, kdv: 20, toplam: 120, olusturma: '' }] });
    assert.ok(O.mukerrerAlis(f, { tedarikciId: U1, no: ' a-1 ' }));
    assert.ok(O.mukerrerAlis(f, { tedarikciId: '33333333-3333-4333-8333-333333333333', no: 'Z', ettn: 'abc' }));
    assert.equal(O.mukerrerAlis(f, { tedarikciId: U1, no: 'A-2' }), undefined);
    assert.equal(O.mukerrerAlis(f, { tedarikciId: U1, no: 'A-1', id: U2 }), undefined, 'kendi kaydını düzenlerken engellenmez');
  });

  await test('T28 Farklı fiyatlı iki parti: hareketli ortalama; eski satış eski maliyetle kalır; fatura iki kez işlenmez', () => {
    const f = finansYap();
    delete f.hbUrunler.u1.maliyet;
    delete f.maliyetGecmisi.u1;
    const fatura = (id, birimNet, adet, ekMaliyet = 0) => F.AlisFaturasiSema.parse({ id, tedarikciId: U1, no: id.slice(0, 4), tarih: '2026-11-20', ...O.alisToplamla([{ urunId: 'u1', ad: 'T', adet, birimNet, kdvOrani: 20 }], ekMaliyet), ekMaliyet, olusturma: '' });
    const a = fatura(U1, 800000, 4, 40000); // 4 adet × 8.000 + 400 TL kargo → birim 8.100 TL
    assert.deepEqual(depo.alisMaliyetleriniIsle(f, a, { u1: 0 }, false, () => 'elle'), ['u1']);
    assert.equal(f.hbUrunler.u1.maliyet, 810000);
    assert.deepEqual(depo.alisMaliyetleriniIsle(f, a, { u1: 0 }, false, () => 'elle'), [], 'ikinci kez işlenmez');
    const sonraki = Date.now() + 5;
    while (Date.now() < sonraki) { /* geçmiş kayıtlarının anı farklı olsun */ }
    const b = fatura(U2, 1000000, 2); // eldeki 4 adet 8.100 + 2 adet 10.000 → (32.400+20.000)/6 = 8.733,33
    depo.alisMaliyetleriniIsle(f, b, { u1: 4 }, false, () => 'elle');
    assert.equal(f.hbUrunler.u1.maliyet, 873333);
    const g = f.maliyetGecmisi.u1;
    assert.equal(g.length, 2);
    assert.equal(F.maliyetBul(f, 'u1', Date.parse(g[1].an) - 1).maliyet, 810000, 'ikinci partiden önceki satış eski maliyette');
    assert.equal(F.maliyetBul(f, 'u1', Date.now() + 1000).maliyet, 873333);
  });

  await test('Ek maliyet (tedarik kargosu) kalemlere kuruş kaybı olmadan dağıtılır', () => {
    const t = O.alisToplamla([{ ad: 'a', adet: 3, birimNet: 1001, kdvOrani: 20 }, { ad: 'b', adet: 1, birimNet: 5000, kdvOrani: 10 }], 1001, 200);
    assert.equal(t.matrah, 3003 + 5000 + 1001);
    assert.equal(t.kdv, Math.round(3003 * 0.2) + 500 + 200);
    const b = O.birimMaliyetler({ ...t, ekMaliyet: 1001 });
    assert.ok(Math.abs(b.reduce((s, x) => s + x.birim * x.adet, 0) - (3003 + 5000 + 1001)) <= 3);
  });

  await test('T19 Tedarikçi ödemesi borcu azaltır, kârı/maliyeti değiştirmez; vadesi geçen borç doğru', () => {
    const f = finansYap({
      alisFaturalari: [
        { id: U2, tedarikciId: U1, no: 'A-1', tarih: '2026-10-01', vade: '2026-10-31', kalemler: [{ urunId: 'u1', ad: 'x', adet: 1, birimNet: 100000, kdvOrani: 20, kdv: 20000, toplamNet: 100000 }], matrah: 100000, kdv: 20000, toplam: 120000, durum: 'onayli', olusturma: '' },
        { id: '33333333-3333-4333-8333-333333333333', tedarikciId: U1, no: 'A-2', tarih: '2026-11-01', vade: '2026-12-31', kalemler: [{ ad: 'y', adet: 1, birimNet: 50000, kdvOrani: 20, kdv: 10000, toplamNet: 50000 }], matrah: 50000, kdv: 10000, toplam: 60000, durum: 'onayli', olusturma: '' },
      ],
      tedarikciOdemeleri: [{ id: '44444444-4444-4444-8444-444444444444', tedarikciId: U1, tarih: '2026-11-05', tutar: 100000, yontem: 'banka', not: '', olusturma: '' }],
    });
    const [c] = O.cariHesaplar(f, '2026-11-10');
    assert.deepEqual([c.alis, c.odenen, c.kalan, c.vadesiGecen], [180000, 100000, 80000, 20000]);
    assert.deepEqual(c.yaklasan, { tarih: '2026-12-31', tutar: 60000 });
    const h = O.ceteleHareketleri(f, [], '2026-10-01', '2026-11-30');
    assert.equal(h.filter((x) => x.kar !== undefined).length, 0, 'alış ve ödeme kâra yazılmaz');
    assert.equal(h.find((x) => x.tur === 'tedarikci-odemesi').nakit, -100000);
    assert.equal(h.filter((x) => x.tur === 'alis-faturasi').reduce((t, x) => t + x.borc, 0), 180000);
  });

  // ───────── Giderler, reklam, KDV ─────────
  await test('Kartla alış cariyi azaltır; banka ödemesi ve kart borcu ayrı çalışır, tekrar kayıt olmaz', async () => {
    const t = await depo.tedarikciKaydet({ ad: 'Kart testi' });
    const odeme = { tedarikciId: t.id, yontem: 'kart', tarih: '2026-11-05', tutar: 50_000, not: '' };
    const islemId = '41414141-abcd-4000-8000-414141414141';
    await Promise.all([depo.tedarikciOdemesiEkle(odeme, islemId), depo.tedarikciOdemesiEkle(odeme, islemId)]);
    let f = await depo.finansOku();
    const alis = O.ceteleHareketleri(f, [], '2026-11-05', '2026-11-05').find((x) => x.anahtar === 'o:' + islemId);
    assert.deepEqual([alis.nakit, alis.borc, alis.kartBorc, alis.kar], [undefined, -50_000, 50_000, undefined]);
    assert.equal(f.tedarikciOdemeleri.filter((x) => x.id === islemId).length, 1);
    const ekstre = { tarih: '2026-11-20', tutar: 30_000, referans: 'BANKA-TEST' };
    await Promise.all([depo.kartEkstreOdemesiEkle(ekstre), depo.kartEkstreOdemesiEkle({ ...ekstre, referans: ' banka-test ' })]);
    await assert.rejects(() => depo.kartEkstreOdemesiEkle({ ...ekstre, tutar: 1 }), /zaten kayıtlı/);
    await assert.rejects(() => depo.kartEkstreOdemesiEkle({ ...ekstre, referans: 'YENI', tutar: 20_001 }), /borcunu aşamaz/);
    await assert.rejects(() => depo.kartEkstreOdemesiEkle({ ...ekstre, referans: 'ÖNCE', tarih: '2026-11-04', tutar: 1 }), /borcunu aşamaz/);
    await assert.rejects(() => depo.tedarikciOdemesiSil(islemId), /ekstresi ödemesi/);
    f = await depo.finansOku();
    assert.deepEqual(O.tedarikciKartHesabi(f, '2026-11-20'), { alis: 50_000, odenen: 30_000, kalan: 20_000 });
    const banka = O.ceteleHareketleri(f, [], '2026-11-20', '2026-11-20').filter((x) => x.tur === 'kart-ekstre-odemesi');
    assert.equal(banka.length, 1);
    assert.deepEqual([banka[0].nakit, banka[0].borc, banka[0].kartBorc, banka[0].kar], [-30_000, undefined, -30_000, undefined]);
  });

  await test('T20 Reklam bakiyesi yükleme kârı düşürmez, yalnız harcanan reklam düşürür', () => {
    const f = finansYap({ giderler: [gider('00000000-0000-4000-8000-000000000001', '2026-11-10', 'reklam-bakiye', 100000), gider('00000000-0000-4000-8000-000000000002', '2026-11-12', 'reklam', 30000)] });
    const o = D.faaliyetOzeti([], f.giderler, '2026-11-01', '2026-11-30');
    assert.equal(o.faaliyetGideri, 30000);
    const h = O.ceteleHareketleri(f, [], '2026-11-01', '2026-11-30');
    assert.equal(h.find((x) => x.tur === 'reklam-bakiye').kar, undefined);
    assert.equal(h.find((x) => x.tur === 'reklam-bakiye').nakit, -100000);
  });

  await test('T27 KDV girilmeyen giderden KDV ayrıştırılmaz; girilende KDV hariç tutar kâra, KDV indirilecek KDV olur', () => {
    // 03.12.2026: KDV'li örnek gider "reklam"; ambalaj ("paket") alımı artık faaliyet gideri değil (kullanılan ambalaj sipariş
    // kârından paketleme olarak düşülür, alım da düşülürse aynı para iki kez gider olurdu) — KDV'si yine indirilir.
    const f = finansYap({ giderler: [
      gider('00000000-0000-4000-8000-000000000003', '2026-11-10', 'diger', 12000),
      { ...gider('00000000-0000-4000-8000-000000000004', '2026-11-11', 'reklam', 12000, 2000), ek: faturaEki },
      { ...gider('00000000-0000-4000-8000-000000000005', '2026-11-12', 'paket', 60000, 10000), ek: faturaEki },
    ] });
    const o = D.faaliyetOzeti([], f.giderler, '2026-11-01', '2026-11-30');
    assert.equal(o.faaliyetGideri, 12000 + 10000, 'ambalaj alımı faaliyet giderine girmez');
    const [k] = O.kdvTablosu(f, [], ['2026-11']);
    assert.equal(k.indirilecekGider, 2000 + 10000, 'ambalaj alımının KDV’si indirilir');
    delete f.giderler[1].ek;
    const [belgesiz] = O.kdvTablosu(f, [], ['2026-11']);
    assert.equal(belgesiz.indirilecekGider, 10000);
    assert.equal(belgesiz.bekleyenGiderKdv, 2000);
  });

  await test('Alış KDV’si kanuni kayıt ayında indirilir, satış beklenmez ve sonraki aya devreder', () => {
    const f = finansYap({ alisFaturalari: [{ id: U2, tedarikciId: U1, no: 'A-1', tarih: '2026-09-30', kdvKayitTarihi: '2026-10-01', ek: faturaEki, kalemler: [{ ad: 'x', adet: 10, birimNet: 927500, kdvOrani: 20, kdv: 1855000, toplamNet: 9275000 }], matrah: 9275000, kdv: 1855000, toplam: 11130000, durum: 'onayli', olusturma: '' }] });
    const d = defter(f, { pazaryeriSiparisleri: [ty('k1', '2026-11-10T09:00:00Z', [{ urunId: 'u1', ad: 'T', adet: 1, tutar: 1350000 }])], envanter });
    const [eylul, ekim, kasim] = O.kdvTablosu(f, d, ['2026-09', '2026-10', '2026-11']);
    assert.equal(eylul.indirilecekAlis, 0);
    assert.equal(ekim.indirilecekAlis, 1855000);
    assert.equal(ekim.odenecek, 0);
    assert.equal(ekim.sonrakineDevir, 1855000);
    assert.equal(kasim.devreden, 1855000);
    assert.equal(kasim.hesaplananDefter, 225000);
    assert.equal(O.kdvTablosu(f, d, ['2026-11'])[0].devreden, 1855000);
    delete f.alisFaturalari[0].kdvKayitTarihi;
    assert.equal(O.kdvTablosu(f, d, ['2026-09'])[0].bekleyenAlisKdv, 1855000);
  });

  await test('KDV: eksik satış faturaları tahminde kalır; iade ve iptal vergisi kendi ayında bir kez düşer', () => {
    const fatura = { id: U1, kanal: 'trendyol', kayit: 'p1', siparisNo: 's1', paketNo: 'p1', no: 'GIB2026000000001',
      tarih: '2026-11-30', alici: 'Test', matrah: 100_000, kdv: 20_000, toplam: 120_000, olusturma: '' };
    const satis = (siparisNo, gun, paketNo, vergi, tur = 'satis') =>
      ({ siparisNo, gun, paketNo, tur, kanal: 'trendyol', saticiGeliri: vergi * 6, kdvHaricGelir: vergi * 5, stopaj: 0 });
    const kasimSatirlari = [satis('s1', '2026-11-30', 'p1', 20_000), satis('s1', '2026-11-30', 'p2', 20_000)];
    const [eksik] = O.kdvTablosu(finansYap({ faturalar: [fatura] }), kasimSatirlari, ['2026-11']);
    assert.deepEqual([eksik.hesaplananFatura, eksik.hesaplananDefter, eksik.hesaplanan, eksik.eksikFatura], [20_000, 40_000, 40_000, 1]);
    const aralikFaturasi = { ...fatura, id: U2, kayit: 'p3', siparisNo: 's3', paketNo: 'p3', no: 'GIB2026000000002',
      tarih: '2026-12-01', matrah: 200_000, kdv: 40_000, toplam: 240_000 };
    for (const [tur, kdv] of [['tam', 20_000], ['kismi', 10_000]]) {
      const belge = { tarih: '2026-12-03T00:00:00Z', belgeTarihi: '2026-12-02', tur, yontem: 'iade-faturasi', belgeNo: 'IADE-1', kdv };
      const f = finansYap({ faturalar: [{ ...fatura, iadeIslemleri: [belge, belge] }, aralikFaturasi] });
      const d = [kasimSatirlari[0], satis('s1', '2026-12-02', 'p1', -kdv, 'iade')];
      const [kasim, aralik] = O.kdvTablosu(f, d, ['2026-11', '2026-12']);
      assert.deepEqual([kasim.hesaplanan, aralik.hesaplanan], [20_000, 40_000 - kdv]);
    }
    const iptal = finansYap({ faturalar: [{ ...fatura, iptal: true, iptalTarihi: '2026-12-02' }, aralikFaturasi] });
    assert.deepEqual(O.kdvTablosu(iptal, [], ['2026-11', '2026-12']).map((x) => x.hesaplanan), [20_000, 20_000]);
  });

  // ───────── Tahsilat, hakediş ─────────
  await test('T14 Hakediş bankaya geçince gelir artmaz; tahsilat yalnız nakit/mutabakat', () => {
    const tyEkstre = [{ id: 'TY-14', tarih: '2026-11-10', brut: 1350000, indirim: 0, iade: 0, komisyon: 48600, hizmet: 1200, kargo: 12000, diger: 0, stopaj: 11250, banka: 1276950 }];
    const s = ty('14', '2026-11-10T09:00:00Z', [{ urunId: 'u1', ad: 'T', adet: 1, tutar: 1350000 }]);
    const once = defter(finansYap({ trendyol: tyEkstre }), { pazaryeriSiparisleri: [s] });
    const f = finansYap({ trendyol: tyEkstre, tahsilatlar: [{ id: '55555555-5555-4555-8555-555555555555', kanal: 'trendyol', tarih: '2026-11-12', tutar: 1276950, aciklama: 'TRENDYOL', kaynak: 'elle', olusturma: '' }] });
    const sonra = defter(f, { pazaryeriSiparisleri: [s] });
    assert.deepEqual(D.defterToplami(sonra), D.defterToplami(once));
    const hk = O.hakedisler(f, sonra, '2026-11-01', '2026-11-30').find((x) => x.kanal === 'trendyol');
    assert.equal(hk.platformOdenen, 1276950);
    assert.equal(hk.tahsilat, 1276950);
    assert.equal(hk.fark, 0);
  });

  await test('Kanal ödeme bildirimi yalnız ödeme gününe göre ve tek kez sayılır', () => {
    const ty = tyFinans.trendyolEkstreSatirlari([], [
      { id: 'A', paymentOrderId: 9, transactionType: 'Ödeme', transactionDate: Date.parse('2026-12-08T12:00:00+03:00'), debt: 123.45 },
      { id: 'B', paymentOrderId: 9, transactionType: 'Ödeme', transactionDate: Date.parse('2026-12-08T12:00:00+03:00'), debt: 123.45 },
    ]);
    const kayit = { tur: 'TotalPayment', tutar: 88159, net: 88159, kdv: 0, gelir: false, durum: 'Paid', siparisTarihi: '2026-11-25', odeme: '2026-12-08T00:00:00Z' };
    const f = finansYap({
      trendyolBekleyen: Object.fromEntries(ty.bekleyen.map(p => [p.kaynak.id, p])),
      hepsiburada: [{ ...kayit, id: 'hb-1' }, { ...kayit, id: 'hb-2', durum: 'Pending' }],
    });
    assert.deepEqual(O.kanalOdemeBildirimleri(f, '2026-12-01', '2026-12-10').map(o => [o.kanal, o.tutar]), [['trendyol', 12345], ['hepsiburada', 88159]]);
    assert.deepEqual(O.kanalOdemeBildirimleri(f, '2026-11-01', '2026-11-30'), []);
  });

  await test('Banka CSV: kanal tanınır, eksi tutar ve başlık alınmaz; aynı hareket ikinci kez eklenmez', () => {
    const satir = [['Tarih', 'Açıklama', 'Tutar'], ['12.11.2026', 'TRENDYOL DSM GRUP ODEME', '12.769,50'], ['13.11.2026', 'PAYTR ODEME KURULUSU', '1.000,00'], ['14.11.2026', 'Market', '-250,00']];
    const r = O.bankaCsvOku(satir);
    assert.deepEqual(r.map((x) => [x.tarih, x.kanal, x.tutar]), [['2026-11-12', 'trendyol', 1276950], ['2026-11-13', 'web', 100000]]);
    assert.equal(depo.tahsilatAnahtari({ ...r[0], aciklama: r[0].aciklama + ' ' }), depo.tahsilatAnahtari(r[0]));
  });

  // ───────── Gün kapanışı ─────────
  await test('T25 Kapanmış güne geç gelen kayıt izlenebilir düzeltme olarak görünür', () => {
    const f = finansYap();
    const s = ty('25', '2026-11-10T09:00:00Z', [{ urunId: 'u1', ad: 'T', adet: 1, tutar: 1350000 }]);
    const d1 = defter(f, { envanter, pazaryeriSiparisleri: [s] });
    const ozet1 = O.gunSonu(O.ceteleHareketleri(f, d1, '2026-11-10', '2026-11-10'), d1);
    const kapanis = F.GunKapanisiSema.parse({ gun: '2026-11-10', kapanis: '2026-11-10T21:00:00Z', ozet: ozet1 });
    assert.deepEqual(O.revizyon(kapanis, ozet1), []);
    f.trendyol.push({ id: 'TY-25', tarih: '2026-11-15', brut: 1350000, indirim: 0, iade: 0, komisyon: 60000, hizmet: 1200, kargo: 12000, diger: 0, stopaj: 11250 });
    f.giderler.push(gider('00000000-0000-4000-8000-000000000005', '2026-11-10', 'reklam', 5000));
    const d2 = defter(f, { envanter, pazaryeriSiparisleri: [s] });
    const fark = O.revizyon(kapanis, O.gunSonu(O.ceteleHareketleri(f, d2, '2026-11-10', '2026-11-10'), d2));
    assert.ok(fark.some((x) => x.alan === 'urunKari'));
    assert.ok(fark.some((x) => x.alan === 'faaliyetKari'));
    assert.equal(kapanis.ozet.satis, 1350000, 'kapanış rakamı silinmedi');
  });

  // ───────── Diğer ─────────
  await test('T15 "Son 30 gün" ile "bu ay" ayrışır', () => {
    const f = finansYap();
    const satislar = [ty('a', '2026-11-20T09:00:00Z', [{ urunId: 'u1', ad: 'T', adet: 1, tutar: 100000 }]), ty('b', '2026-12-05T09:00:00Z', [{ urunId: 'u1', ad: 'T', adet: 1, tutar: 200000 }])];
    const buAy = defter(f, { envanter, pazaryeriSiparisleri: satislar, bas: '2026-12-01', son: '2026-12-15' });
    const son30 = defter(f, { envanter, pazaryeriSiparisleri: satislar, bas: '2026-11-16', son: '2026-12-15' });
    assert.equal(D.defterToplami(buAy).musteriOdedigi, 200000);
    assert.equal(D.defterToplami(son30).musteriOdedigi, 300000);
  });

  await test('T16 Yalnız iade içeren yeni ekstre çekimi eski satış kaydını silmez', () => {
    const eski = { id: 'TY-16', tarih: '2026-11-10', brut: 1350000, indirim: 0, iade: 0, komisyon: 48600, hizmet: 0, kargo: 12000, diger: 0, banka: 1289400 };
    const yeni = { id: 'TY-16', tarih: '2026-11-20', brut: 0, indirim: 0, iade: 1350000, komisyon: -48600, hizmet: 0, kargo: 0, diger: 0, parcalar: { r1: { tarih: Date.parse('2026-11-20'), tur: 'Return', odenen: false, brut: 0, indirim: 0, iade: 1350000, komisyon: -48600, hizmet: 0, kargo: 0, diger: 0, banka: -1301400, stopaj: 0 } } };
    const b = tyFinans.trendyolBirlestir(eski, yeni);
    assert.equal(b.brut, 1350000, 'satış korunur');
    assert.equal(b.iade, 1350000);
  });

  await test('T17/T24 Kampanya bitince güncel kâr artar, geçmiş satış değişmez; maliyetin altındaki fiyat uyarı verir', () => {
    const f = finansYap();
    const s = ty('17', '2026-11-10T09:00:00Z', [{ urunId: 'u1', ad: 'T', adet: 1, tutar: 1100000 }]);
    const gecmis = defter(f, { envanter, pazaryeriSiparisleri: [s] })[0].netKar;
    const ortak = { oranBp: 360, komisyonKdvDahil: true, urunKdv: 20, desi: 3, kargoFirmasi: 'aras', islemBedeli: 0, hizmetBedeli: 0, stopajBp: 100, maliyet: 791667 };
    assert.ok(tarife.satisHesabi({ ...ortak, fiyat: 1350000 }).netKar > tarife.satisHesabi({ ...ortak, fiyat: 1100000 }).netKar);
    assert.equal(defter(f, { envanter, pazaryeriSiparisleri: [s] })[0].netKar, gecmis);
    assert.equal(kanalFiyat.fiyatGuvenlikKontrolu({ hedefTL: 7000, maliyetKurus: 791667 }).tur, 'maliyet-alti');
    assert.equal(kanalFiyat.fiyatGuvenlikKontrolu({ hedefTL: 13500, maliyetKurus: 791667 }).riskli, false);
  });

  await test('T18 İadede geri alınmayan kargo ve komisyon korunur (zarar satırı)', () => {
    const f = finansYap({ trendyol: [{ id: 'TY-18', tarih: '2026-11-15', brut: 1350000, indirim: 0, iade: 1350000, komisyon: 6000, hizmet: 0, kargo: 24000, diger: 0, stopaj: 0 }] });
    const d = defter(f, { pazaryeriSiparisleri: [ty('18', '2026-11-10T09:00:00Z', [{ urunId: 'u1', ad: 'T', adet: 1, tutar: 1350000 }], 'iade')] });
    const kayip = d.find((r) => r.tur === 'iade-kaybi');
    assert.equal(kayip.netKar, -25000);
    assert.equal(kayip.gun, '2026-11-15', 'zarar iade gününe yazılır');
    assert.equal(d.find((r) => r.tur === 'satis').gun, '2026-11-10', 'satış kendi gününde kalır');
    assert.equal(D.defterToplami(d).netKar, -25000, 'satış + ters kayıt + zarar = zarar');
  });

  await test('Web: PayTR komisyonu girilince web kârından ve hakedişten düşülür; girilmezse not düşülür', () => {
    const s = { no: 'W1', token: 't', tarih: '2026-11-10T10:00:00Z', durum: 'teslim-edildi', musteri: { ad: 'A', soyad: 'B', tel: '1' }, teslimat: { il: 'x', ilce: 'y', adres: 'z' }, fatura: { tip: 'bireysel' },
      kalemler: [{ tip: 'urun', id: 'u1', ad: 'T', adet: 1, birimFiyat: 13500, indirim: 0, toplam: 13500, parcalar: [] }], urunlerToplami: 13500, setIndirimi: 0, sepetIndirimi: 0, kampanyaIndirimi: 0, kargo: 0, toplam: 13500, stokDusuldu: true, gecmis: [{ tarih: '2026-11-10T10:00:00Z', durum: 'odendi' }] };
    const fsiz = finansYap();
    const kartli = { ...s, paytr: { sonuc: 'odendi', test: false } };
    const posuz = defter(fsiz, { webSiparisleri: [kartli] })[0];
    assert.match(posuz.not ?? '', /PayTR komisyon oranı girilmedi/);
    const fli = finansYap({ onMuhasebe: { posOranBp: 249, posSabit: 25 } });
    const poslu = defter(fli, { webSiparisleri: [kartli] })[0];
    const posNet = Math.round(1350000 * 249 / 10000) + 25;
    assert.equal(posuz.netKar, undefined);
    assert.equal(posuz.hakedis, undefined);
    assert.equal(defter(fsiz, { webSiparisleri: [s] })[0].netKar - poslu.netKar, posNet);
    assert.equal(poslu.hakedis, 1350000 - posNet);
  });

  await test('Yapılacaklar: maliyetsiz ürün, taslak alış faturası, vadesi geçen borç ve POS eksikliği görünür; çözülünce kaybolur', () => {
    const f = finansYap({
      alisFaturalari: [{ id: U2, tedarikciId: U1, no: 'A-1', tarih: '2026-10-01', vade: '2026-10-31', kalemler: [{ ad: 'x', adet: 1, birimNet: 100, kdvOrani: 20, kdv: 20, toplamNet: 100 }], matrah: 100, kdv: 20, toplam: 120, durum: 'taslak', olusturma: '' }],
    });
    delete f.hbUrunler.u2.maliyet;
    const kodlar = O.gorevler(f, [], magaza, '2026-11-10').map((g) => g.kod);
    assert.ok(kodlar.includes('maliyet'));
    assert.ok(kodlar.includes('alis-taslak'));
    f.alisFaturalari[0].durum = 'onayli';
    f.hbUrunler.u2.maliyet = 100;
    const sonra = O.gorevler(f, [], magaza, '2026-11-10').map((g) => g.kod);
    assert.ok(!sonra.includes('maliyet') && !sonra.includes('alis-taslak'));
    assert.ok(sonra.includes('vade-gecti:' + U1));
  });

  await test('Tek görev kaynağı (T-A1): fatura görevi Fatura Merkezi sayısını kullanır; bekleyen hakediş tek hesaptan', () => {
    const f = finansYap({ trendyol: [{ id: 'TY-77', tarih: '2026-11-10', brut: 1350000, indirim: 0, iade: 0, komisyon: 48600, hizmet: 1200, kargo: 12000, diger: 0, stopaj: 11250 }] });
    // Fatura: 30 günlük ikinci bir sayım yok; çağıran Fatura Merkezi'nin (faturaAdaylari) sayısını verir
    const yok = O.gorevler(f, [], magaza, '2026-11-10');
    assert.ok(!yok.some((g) => g.kod === 'fatura'));
    const fatura = O.gorevler(f, [], magaza, '2026-11-10', undefined, 4).find((g) => g.kod === 'fatura');
    assert.equal(fatura.sayi, 4);
    assert.match(fatura.metin, /4 satış/);
    // Bekleyen hakediş: İş Merkezi ve Finans Özeti aynı yardımcıyı kullanır, toplam = kanalların kesin + tahmini toplamı
    const s = ty('77', '2026-11-10T09:00:00Z', [{ urunId: 'u1', ad: 'T', adet: 1, tutar: 1350000 }]);
    const d = defter(f, { pazaryeriSiparisleri: [s] });
    const b = O.bekleyenHakedis(f, d, '2026-11-01', '2026-11-30', '2026-11-30');
    const liste = O.hakedisler(f, d, '2026-11-01', '2026-11-30', '2026-11-30');
    assert.equal(b.toplam, liste.reduce((t, k) => t + k.bekleyenKesin + k.bekleyenTahmini, 0));
    assert.equal(b.kanallar.find((k) => k.kanal === 'trendyol').tutar, 1276950, 'bankası boş ekstre satırı kesin bekleyen hakediştir');
  });

  // 06.12.2026 canlı hata: ekstresi gelmiş ama kargo faturası gelmediği için "tahmini" kalan sipariş, beklenen tahsilatta hem ekstreden
  // hem tahminden sayılıyordu (Trendyol 474 bin TL gösteriyordu, gerçek ~367 bin). Ayrıca ekstrede kargo yoksa kargo düşülmemişti.
  await test('Beklenen tahsilat: ekstresi olan sipariş iki kez sayılmaz; ekstrede kargo yoksa siparişin kargo tahmini düşülür', () => {
    const f = finansYap({ trendyol: [{ id: 'TY-88', tarih: '2026-11-10', brut: 1350000, indirim: 0, iade: 0, komisyon: 48600, hizmet: 0, kargo: 0, diger: 0, stopaj: 11250 }] });
    const s = ty('88', '2026-11-10T09:00:00Z', [{ urunId: 'u1', ad: 'T', adet: 1, tutar: 1350000 }]);
    const s2 = ty('89', '2026-11-11T09:00:00Z', [{ urunId: 'u1', ad: 'T', adet: 1, tutar: 1350000 }]);
    const d = defter(f, { pazaryeriSiparisleri: [s, s2] });
    const r88 = d.find((r) => r.siparisNo === '88' && r.tur === 'satis');
    const r89 = d.find((r) => r.siparisNo === '89' && r.tur === 'satis');
    assert.notEqual(r88.durum, 'kesin', 'kargo faturası gelmediği için tahmini');
    const tyB = O.hakedisler(f, d, '2026-11-01', '2026-11-30', '2026-11-30').find((k) => k.kanal === 'trendyol');
    assert.equal(tyB.bekleyenKesin, r88.hakedis, 'ekstrede kargo yok: siparişin kargo tahmini düşülmüş hakedişi');
    assert.ok(r88.hakedis < 1350000 - 48600 - 11250, 'kargo tahmini düşülmüş olmalı');
    assert.equal(tyB.bekleyenTahmini, r89.hakedis, 'ekstresi olan 88 tahminde ikinci kez sayılmaz; yalnız ekstresiz 89');
    // Ekstrede stopaj yoksa (Trendyol sonradan yazar) KDV hariç net satışın %1'i tahmini düşülür; varsa ekstredeki tutar
    const fS = finansYap({ trendyol: [{ id: 'TY-88', tarih: '2026-11-10', brut: 1350000, indirim: 0, iade: 0, komisyon: 48600, hizmet: 0, kargo: 0, diger: 0 }] });
    const rS = defter(fS, { pazaryeriSiparisleri: [s] }).find((r) => r.siparisNo === '88' && r.tur === 'satis');
    assert.equal(rS.stopaj, Math.round(rS.kdvHaricGelir / 100), 'stopaj tahmini = KDV hariç satışın %1i');
    assert.equal(rS.hakedis, r88.hakedis, 'ekstredeki 112,50 TL stopajla aynı hakediş (1.125.000 × %1)');
  });

  // 06.12.2026 canlı hata: HB satış (Payment) + stopaj kaydı geldi, komisyon kaydı henüz yok → komisyon 0 sayılıyordu (889 TL'lik
  // satışta kâr 117 TL göründü; gerçek ~20 TL). Siparişin kendi komisyonu (oran × KDV dahil fiyat, üstüne KDV) düşülmeli.
  await test('Hepsiburada: komisyon kaydı gelmeden siparişteki komisyon düşülür (KDV hariç = oran × fiyat); tahsilat da buna göre', () => {
    const hbSip = { ...ty('48', '2026-12-02T23:27:00Z', [{ urunId: 'u2', ad: 'Chopper', adet: 1, tutar: 88900, komisyonBp: 900, komisyonTutari: 8001, kdvOrani: 20 }], 'teslim-edildi'),
      id: 'hepsiburada-48', kanal: 'hepsiburada', kargoFirma: 'hepsiJET' };
    const kayit = (id, tur, gelir, tutar) => ({ id, tur, durum: 'Bekliyor', gelir, tutar, kdv: 0, net: tutar, siparisNo: '48', vade: '2026-12-20' });
    const f = finansYap({ hepsiburada: [kayit('p1', 'Payment', true, 88900), kayit('s1', 'Stoppage', false, 741)] });
    const [r] = defter(f, { pazaryeriSiparisleri: [hbSip] }).filter((x) => x.tur === 'satis');
    assert.equal(r.komisyon, 9601, 'komisyon 80,01 + KDV 16,00');
    assert.notEqual(r.durum, 'kesin', 'komisyon kaydı gelene kadar tahmini');
    const d = defter(f, { pazaryeriSiparisleri: [hbSip] });
    const hb = O.hakedisler(f, d, '2026-12-01', '2026-12-31', '2026-12-06').find((k) => k.kanal === 'hepsiburada');
    assert.equal(hb.bekleyenKesin + hb.bekleyenTahmini, r.hakedis, 'beklenen tahsilat = kayıt toplamı değil, komisyon ve kargo düşülmüş hakediş');
    assert.ok(r.hakedis < 88900 - 741 - 9601, 'kargo tahmini de düşülmüş');
    // Komisyon kaydı gelince tahmin yerine o kullanılır
    const f2 = finansYap({ hepsiburada: [kayit('p1', 'Payment', true, 88900), kayit('s1', 'Stoppage', false, 741), { ...kayit('c1', 'Commission', false, 9601), kdv: 1600, net: 8001 }] });
    const [r2] = defter(f2, { pazaryeriSiparisleri: [hbSip] }).filter((x) => x.tur === 'satis');
    assert.equal(r2.komisyon, 9601, 'kayıttaki komisyon, iki kez değil');
  });

  await test('HB hesaplayıcı kaydı (hbUrunKaydet) paketleme ve paket alanlarını silmez', async () => {
    await depo.paketlemeTopluKaydet([{ urunId: 'u1', paketleme: 4000, varsayilan: { kategori: 'elle', kdv: 20 } }], undefined, 'qa');
    await depo.urunKargoPaketKaydet('u1', { kategori: 'elle', kdv: 20 }, { paketOlcu: { en: 40, boy: 30, yukseklik: 30 }, desiKaynak: 'olculen' });
    await depo.hbUrunKaydet('u1', { kategori: 'elle', desi: 12, kdv: 20, maliyet: 791667, oranBp: 900 });
    const u = (await depo.finansOku()).hbUrunler.u1;
    assert.deepEqual([u.paketleme, u.paketOlcu?.en, u.desiKaynak, u.desi, u.oranBp], [4000, 40, 'olculen', 12, 900]);
  });

  // ───────── Yetki ─────────
  await test('T23 Muhasebeci yalnız finansı görür; rol imzalı çerezde değiştirilemez; yönetici parolası muhasebeci sayılmaz', async () => {
    const cerez = () => { const c = { deger: '', set(_a, v) { c.deger = v; } }; return c; };
    const y = cerez(); oturum.oturumAc(y, true);
    const m = cerez(); oturum.oturumAc(m, true, 'muhasebeci');
    assert.equal(await oturum.oturumRolu(y.deger), 'yonetici');
    assert.equal(await oturum.oturumRolu(m.deger), 'muhasebeci');
    assert.equal(await oturum.oturumRolu('y' + m.deger.slice(1)), undefined, 'rol harfi değiştirilen çerez geçersiz');
    assert.equal(oturum.muhasebeciParolaDogruMu('test-muhasebeci-parolasi'), true);
    assert.equal(oturum.muhasebeciParolaDogruMu('test-yonetici-parolasi-1'), false);
    assert.equal(oturum.muhasebeciIzinli('/yonetim/finans/karlilik', 'GET'), true);
    assert.equal(oturum.muhasebeciIzinli('/yonetim/finans/rapor', 'GET'), true);
    assert.equal(oturum.muhasebeciIzinli('/yonetim/finans/alis', 'POST'), false, 'kayıt değiştiremez');
    assert.equal(oturum.muhasebeciIzinli('/yonetim/urunler', 'GET'), false);
    assert.equal(oturum.muhasebeciIzinli('/yonetim/finansx', 'GET'), false);
    assert.equal(oturum.muhasebeciIzinli('/api/yonetim/x', 'GET'), false);
    assert.equal(oturum.muhasebeciIzinli('/yonetim/cikis', 'POST'), true);
  });

  await test('Excel: yeni sayfalar panel hesabıyla aynı (çetele, cari, KDV, alış faturaları, stok)', () => {
    const f = finansYap({
      alisFaturalari: [{ id: U2, tedarikciId: U1, no: 'A-1', tarih: '2026-11-15', kdvKayitTarihi: '2026-11-20', ek: faturaEki, kalemler: [{ urunId: 'u1', ad: 'x', adet: 2, birimNet: 100000, kdvOrani: 20, kdv: 40000, toplamNet: 200000 }], matrah: 200000, kdv: 40000, toplam: 240000, durum: 'onayli', olusturma: '' }],
    });
    const py = [ty('ex', '2026-11-10T09:00:00Z', [{ urunId: 'u1', ad: 'T', adet: 1, tutar: 1350000 }])];
    const d = defter(f, { envanter, pazaryeriSiparisleri: py, bas: '2026-11-01', son: '2026-11-30' });
    const t = disari.muhasebeTablolari(f, [], '2026-11-01', '2026-11-30', py, d, magaza);
    const kod = (k) => t.find((x) => x.kod === k);
    for (const k of ['alis-faturalari', 'cari', 'tedarikci-odemeleri', 'tahsilatlar', 'kdv', 'stok', 'cetele']) assert.ok(kod(k), k + ' sayfası var');
    const cari = kod('cari').satirlar[1];
    assert.equal(cari[4], 2400, 'kalan borç');
    const kdv = kod('kdv').satirlar.find((r) => r[0] === '2026-11');
    assert.equal(kdv[4], 400, 'indirilecek alış KDV');
    const stok = kod('stok').satirlar.find((r) => String(r[0]).includes('Tencere'));
    assert.equal(stok[3], 4 * 7916.67);
    const cetele = kod('cetele').satirlar;
    assert.equal(cetele.length - 1, O.ceteleHareketleri(f, d, '2026-11-01', '2026-11-30').length);
  });

  await test('Trendyol yeni ilan taslağı: site kategorisi Trendyol kategorisi/başlıktan doğru tahmin edilir', async () => {
    const ty = await vite.ssrLoadModule('/src/lib/trendyolIceAktar.ts');
    const k = ['duduklu-tencere', 'tencere', 'tava', 'aksesuar', 'saklama', 'sofra', 'mutfak-aletleri', 'temizlik'].map((id) => ({ id }));
    assert.equal(ty.kategoriTahmini(k, 'Ev › Pişirme › Düdüklü Tencere', 'Fissler Vitaquick 6 L'), 'duduklu-tencere');
    assert.equal(ty.kategoriTahmini(k, 'Ev › Pişirme › Tava', 'Tefal Hard Titanium Tava 24 cm'), 'tava');
    assert.equal(ty.kategoriTahmini(k, 'Kavanoz', 'ERATEC Cam Kavanoz'), 'saklama');
    assert.equal(ty.kategoriTahmini(k, 'Sehpa', 'Zigon Sehpa Siyah'), 'sofra');
    assert.equal(ty.kategoriTahmini(k, undefined, 'Tefal 5 Second Chopper'), 'mutfak-aletleri');
    assert.equal(ty.kategoriTahmini(k, 'Bilinmeyen', 'Gizemli Ürün'), 'aksesuar');
    assert.equal(ty.kategoriTahmini([{ id: 'x' }], 'Tava'), 'x', 'sitede olmayan kategori seçilmez');
  });

  await test('STAB01-FIN-01: Hepsiburada %0,80 PaymentServiceCostReflection (KDV hariç matrah + %20 KDV) ve sıfır çift düşüm', async () => {
    const kampanya = await vite.ssrLoadModule('/src/lib/kampanya.ts');
    const hbUrun = { id: 'rondo', marka: 'Tefal', kisaAd: 'Rondo', ad: 'Tefal Rondo', kategoriler: ['mutfak-aletleri'], sku: 'K1330404', fiyat: 889, stok: 2, durum: 'yayinda' };
    const mHb = { urunler: [hbUrun], setler: [] };
    const envHb = { kanallar: { trendyol: { urunler: {}, ilanlar: {} }, hepsiburada: { urunler: { rondo: { kod: 'HBV00000BJGWD', satista: true, ozelFiyat: 889 } }, ilanlar: {} } } };
    const fBaz = F.FinansSema.parse({
      belgeler: [], giderler: [], trendyol: [], olaylar: [],
      maliyetGecmisi: { rondo: [{ an: '2026-01-01T00:00:00Z', maliyet: 54167 }] },
      hbUrunler: { rondo: { kategori: 'elle', oranBp: 900, desi: 2, kdv: 20, maliyet: 54167, paketleme: 2000 } },
      hbAyar: { kargoFirmasi: 'hepsijet', stopajBp: 100, islemBedeli: 0, hizmetBedeli: 0 },
    });
    // 1) Fiyat motoru / tarife hesabı: 889 TL (KDV hariç 740,83 TL) → %0,80 = 5,93 TL net + 1,19 TL KDV = 7,12 TL; hakediş = 680,07 TL
    const g889 = kampanya.kanalGirdisi(hbUrun, 'hepsiburada', fBaz, envHb, { hepsiburada: 'hepsiJET' }).girdi;
    const h889 = tarife.satisHesabi({ ...g889, fiyat: 88900 });
    const odemeKalemi889 = h889.kalemler.find((k) => k.ad === 'Ödeme hizmet bedeli');
    assert.deepEqual(odemeKalemi889, { ad: 'Ödeme hizmet bedeli', net: 593, kdv: 119 }, '889 TL ödeme hizmet bedeli kuruşu kuruşuna canlı API ile aynı');
    assert.equal(h889.hesabaYatan, 68007, '889 TL hakediş 680,07 TL');
    // 2.399 TL (KDV hariç 1.999,17 TL, 4 desi hepsiJET = 107,99 + KDV = 129,59 TL) → %0,80 = 15,99 TL net + 3,20 TL KDV = 19,19 TL; hakediş = 1.971,14 TL
    const h2399 = tarife.satisHesabi({ ...g889, desi: 4, kargoNet: 10799, fiyat: 239900 });
    assert.deepEqual(h2399.kalemler.find((k) => k.ad === 'Ödeme hizmet bedeli'), { ad: 'Ödeme hizmet bedeli', net: 1599, kdv: 320 });
    assert.equal(h2399.hesabaYatan, 197114, '2.399 TL hakediş 1.971,14 TL');

    // 2) Sipariş / satış defteri 3 aşamada çift düşüm yapmaz: (a) ekstresiz tahmin, (b) kısmi ekstre (yalnız Payment+Stoppage), (c) tam ekstre
    const hbSip = [{
      id: 'hepsiburada-4880965881', kanal: 'hepsiburada', siparisNo: '4880965881', paketNo: '5552578304',
      tarih: '2026-12-03T10:00:00Z', durum: 'teslim-edildi', hamDurum: 'Delivered', kargoFirma: 'hepsiJET', toplam: 88900,
      kalemler: [{ anahtar: 'k0', urunId: 'rondo', ad: 'Tefal Rondo', adet: 1, tutar: 88900, desi: 2, kdvOrani: 20, komisyonBp: 900, komisyonTutari: 8001, komisyonKaynagi: 'kanal', durum: 'teslim-edildi', stok: 'dusuldu', dusulen: 1, eksik: 0 }],
      kaynak: 'api', stokDisi: false, ilkAktarim: '2026-12-03T10:01:00Z', sonAktarim: '2026-12-03T10:01:00Z', gecmis: [],
    }];
    const rTahmin = D.satisDefteri({ webSiparisleri: [], pazaryeriSiparisleri: hbSip, magaza: mHb, finans: fBaz, envanter: envHb, kanalDurumuBul: () => 'canli' })[0];
    assert.equal(rTahmin.durum, 'tahmini');
    assert.equal(rTahmin.hizmet, 712);
    assert.equal(rTahmin.hakedis, 68007);

    const fKismi = F.FinansSema.parse({
      ...fBaz,
      hepsiburada: [
        { id: 'tx-pay', tur: 'Payment', durum: 'WillBePaid', gelir: true, tutar: 88900, kdv: 14817, net: 74083, siparisNo: '4880965881' },
        { id: 'tx-stp', tur: 'Stoppage', durum: 'WillBePaid', gelir: false, tutar: 741, kdv: 0, net: 741, siparisNo: '4880965881' },
      ],
    });
    const rKismi = D.satisDefteri({ webSiparisleri: [], pazaryeriSiparisleri: hbSip, magaza: mHb, finans: fKismi, envanter: envHb, kanalDurumuBul: () => 'canli' })[0];
    assert.equal(rKismi.durum, 'tahmini', 'kesinti faturaları gelmeden kesin sayılmaz');
    assert.equal(rKismi.hizmet, 712, 'kısmi ekstrede tahmini %0,80 düşülür');
    assert.equal(rKismi.netKar, rTahmin.netKar);

    const fTam = F.FinansSema.parse({
      ...fBaz,
      hepsiburada: [
        ...fKismi.hepsiburada,
        { id: 'tx-com', tur: 'Commission', durum: 'Paid', gelir: false, tutar: 9601, kdv: 1600, net: 8001, siparisNo: '4880965881' },
        { id: 'tx-shp', tur: 'ShipmentCostSharingExpense', durum: 'Paid', gelir: false, tutar: 9839, kdv: 1640, net: 8199, siparisNo: '4880965881' },
        { id: 'tx-psc', tur: 'PaymentServiceCostReflection', durum: 'Paid', gelir: false, tutar: 712, kdv: 119, net: 593, siparisNo: '4880965881' },
      ].map((x) => ({ ...x, durum: 'Paid' })),
    });
    const rTam = D.satisDefteri({ webSiparisleri: [], pazaryeriSiparisleri: hbSip, magaza: mHb, finans: fTam, envanter: envHb, kanalDurumuBul: () => 'canli' })[0];
    assert.equal(rTam.durum, 'kesin');
    assert.equal(rTam.hizmet, 712, 'kesinleşen kayıtta tahmin ikinci kez düşülmez');
    assert.equal(rTam.hakedis, 68007);
    assert.equal(rTam.netKar, rTahmin.netKar, 'tahmin ile kesinleşen net kâr kuruşu kuruşuna aynı');
  });

  await test('Trendyol kargo ve reklam faturaları açıklama olmadan tanınır, kesin ekstre vadesi gösterilir', () => {
    const tarih = Date.parse('2026-12-09T12:00:00+03:00');
    const ham = { transactionDate: tarih, paymentDate: '2026-12-16', currency: 'TRY', credit: 0 };
    const e = tyFinans.trendyolEkstreSatirlari([], [
      { ...ham, id: 'KF-1', transactionType: 'Kargo Fatura', debt: 120 },
      { ...ham, id: 'RF-1', transactionType: 'Reklam Faturası', debt: 240 },
    ]);
    const finans = finansYap({ trendyol: e.satirlar });
    assert.equal(finans.trendyol.find(x => x.id === 'TY-K-KF-1')?.kargo, 12000);
    assert.equal(O.tyReklamKesintisi(finans, '2026-12-01', '2026-12-31'), 24000);
    const ty = O.hakedisler(finans, [], '2026-12-01', '2026-12-31', '2026-12-10')[0];
    assert.deepEqual(ty.takvim, [{ tarih: '2026-12-16', tutar: -36000 }]);
  });

  await test('STAB01-FIN-02: Trendyol Komisyon Faturası yalnız resmî servis + işlem türü + belge serisiyle mutabakat sayılır; reklam ve ceza ayrılır', async () => {
    const ozT = await vite.ssrLoadModule('/src/lib/ozTanilama.ts');
    const PY = await vite.ssrLoadModule('/src/lib/pazaryeri.ts');
    const r = tyFinans.trendyolEkstreSatirlari(
      [
        // settlements içinde ya da siparişe bağlı gelen "Komisyon Faturası" metni gevşek eşleşmeyle mutabakat sayılamaz
        { id: '991', transactionDate: 1795824000000, transactionType: 'Komisyon Faturası', orderNumber: '1190001', debt: 50, credit: 0, currency: 'TRY' },
      ],
      [
        // Resmî otherfinancials + GİB belge serisi (DCA2026...) + siparişsiz → mutabakat
        { id: 'DCA2026000582056', transactionDate: 1795824000000, transactionType: 'Komisyon Faturası', debt: 127.60, credit: 0, currency: 'TRY' },
        // Belge serisi olmayan şüpheli kayıt → sınıflandırılmadı kalmalı
        { id: 'belgesiz-123', transactionDate: 1795824000000, transactionType: 'Komisyon Faturası', debt: 127.60, credit: 0, currency: 'TRY' },
        // Gevşek metin benzerliği ("Komisyon Mutabakat Kesintisi" gibi uydurma tür) → sınıflandırılmadı kalmalı
        { id: 'DCA2026000599999', transactionDate: 1795824000000, transactionType: 'Komisyon Mutabakat Ek Kesinti', debt: 90, credit: 0, currency: 'TRY' },
        // Reklam faturası ile ceza faturası altTür ile ayrışır
        { id: 'TYR2026000000001', transactionDate: 1795824000000, transactionType: 'Kesinti Faturası', description: 'Sponsorlu Ürün Reklam Faturası', debt: 1200, credit: 0, currency: 'TRY' },
        { id: 'TYC2026000000002', transactionDate: 1795824000000, transactionType: 'Kesinti Faturası', description: 'Tedarik Edememe Ceza Faturası', debt: 300, credit: 0, currency: 'TRY' },
      ],
    );
    const bul = (id) => r.bekleyen.find((x) => x.kaynak?.id === id);
    assert.equal(bul('DCA2026000582056')?.kaynak?.durum, 'mutabakat');
    assert.equal(bul('DCA2026000582056')?.kaynak?.faturaNo, 'DCA2026000582056');
    assert.equal(bul('991')?.kaynak?.durum, 'siniflandirilmadi', 'settlements/siparişli kayıt mutabakat sayılamaz');
    assert.equal(bul('belgesiz-123')?.kaynak?.durum, 'siniflandirilmadi', 'belge serisi olmayan kayıt mutabakat sayılamaz');
    assert.equal(bul('DCA2026000599999')?.kaynak?.durum, 'siniflandirilmadi', 'metin benzerliğiyle sınıf belirlenemez');

    const reklamSatir = r.satirlar.find((x) => x.id === 'TY-K-TYR2026000000001');
    const cezaSatir = r.satirlar.find((x) => x.id === 'TY-K-TYC2026000000002');
    assert.equal(Object.values(reklamSatir.parcalar)[0].kaynak.altTur, 'reklam');
    assert.equal(Object.values(cezaSatir.parcalar)[0].kaynak.altTur, 'ceza');

    // Veritabanında önceki çekimden "siniflandirilmadi" kalmış doğrulanabilir DCA2026... kaydı da öz-tanılamada yanlış alarm üretmez
    const fEski = finansYap({
      trendyolBekleyen: {
        DCA2026000582056: {
          tarih: 1795824000000, tur: 'KomisyonFaturası', odenen: false, brut: 0, indirim: 0, iade: 0, komisyon: 0, hizmet: 0, kargo: 0, diger: 0, banka: 0, stopaj: 0,
          kaynak: { id: 'DCA2026000582056', servis: 'otherfinancials', hamTur: 'Komisyon Faturası', borc: 12760, alacak: 0, paraBirimi: 'TRY', durum: 'siniflandirilmadi' },
        },
      },
    });
    const ayar = PY.bosAyarlar();
    const tanilar = ozT.ozTanilama({ magaza, webSiparisleri: [], pazar: [], finans: fEski, baglam: { finans: fEski, ayar, firmalar: {}, webKargo: { ucret: 99, ucretsizEsik: 1999 } }, webAyrilan: new Map() });
    assert.equal(tanilar.find((t) => t.kod === 'siniflanmamis'), undefined);
  });

  await test('STAB01-FIN-03: Teslim edilememe ve kısmi iptalde fatura/belge takibi yeşil "Fatura tamam" göstermez; fatura öncesi kısmi iptal yanlış alarm vermez', async () => {
    const SM = await vite.ssrLoadModule('/src/lib/siparisMerkezi.ts');
    const FM = await vite.ssrLoadModule('/src/lib/faturaMerkezi.ts');
    const PY = await vite.ssrLoadModule('/src/lib/pazaryeri.ts');
    const ayar = PY.bosAyarlar();
    // 1) Canlı 11899558718 senaryosu: teslim-edilemedi + kesilmiş/iletilmiş fatura (stok geri alınmış olsa bile fatura belgesi kırmızı kalmalı)
    const sUndelivered = ty('11899558718', '2026-12-01T10:00:00Z', [{ urunId: 'u1', ad: 'Zigon', adet: 1, tutar: 270000, durum: 'teslim-edilemedi', stok: 'geri-alindi', dusulen: 0 }], 'teslim-edilemedi', { paketNo: '4410407158' });
    const f1 = finansYap({
      faturalar: [{ id: U1, kanal: 'trendyol', kayit: sUndelivered.id, siparisNo: '11899558718', no: 'TY-4410407158', tarih: '2026-12-02', alici: 'Müşteri', matrah: 245455, kdv: 24545, toplam: 270000, iletim: { durum: 'elle' }, olusturma: '2026-12-02T10:00:00Z' }],
    });
    const sm1 = SM.siparisMerkeziOlustur({ webSiparisleri: [], pazaryeriSiparisleri: [sUndelivered], magaza, finans: f1, envanter: ayar, kanalDurumuBul: () => 'canli' })[0];
    assert.equal(sm1.fatura.renk, 'kirmizi', 'teslim edilemeyen faturalı sipariş yeşil Fatura tamam olamaz');
    assert.equal(sm1.kontrolGerekli, true);
    assert.equal(sm1.islemBekliyorMu, true);

    // 2) Kısmi iptal: 2 kalemli pakette 1 kalem fatura kesilmeden ÖNCE iptal edilmişse (fatura yalnız kalan 1.350 TL için kesildiyse) iade belgesi istenmez
    const sKismi = ty('119002', '2026-12-02T10:00:00Z', [
      { urunId: 'u1', ad: 'Tencere', adet: 1, tutar: 1350000, durum: 'teslim-edildi' },
      { urunId: 'u2', ad: 'Tava', adet: 1, tutar: 150000, durum: 'iptal', stok: 'geri-alindi', dusulen: 0 },
    ], 'teslim-edildi');
    const fOnceIptal = finansYap({
      faturalar: [{ id: U1, kanal: 'trendyol', kayit: sKismi.id, siparisNo: '119002', no: 'GIB2026000000010', tarih: '2026-12-02', alici: 'Müşteri', matrah: 1125000, kdv: 225000, toplam: 1350000, iletim: { durum: 'gonderildi' }, olusturma: '2026-12-02T12:00:00Z' }],
    });
    const adayOnce = FM.faturaAdaylari(fOnceIptal, [], [sKismi], ayar)[0];
    assert.equal(adayOnce.iade, undefined, 'faturaya hiç girmemiş kısmi iptal için iade faturası istenmez');

    // Aynı pakette fatura İKİ kalem için (1.500 TL) kesildikten SONRA 150 TL kalem iptal/iade olduysa kısmi iade belgesi zorunludur
    const fSonraIptal = finansYap({
      faturalar: [{ id: U2, kanal: 'trendyol', kayit: sKismi.id, siparisNo: '119002', no: 'GIB2026000000011', tarih: '2026-12-02', alici: 'Müşteri', matrah: 1250000, kdv: 250000, toplam: 1500000, iletim: { durum: 'gonderildi' }, olusturma: '2026-12-02T10:05:00Z' }],
    });
    const adaySonra = FM.faturaAdaylari(fSonraIptal, [], [sKismi], ayar)[0];
    assert.equal(adaySonra.iade?.tur, 'kismi');
    assert.equal(adaySonra.iade?.belgeGerekli, true);
  });

  console.log(`\nSonuç: ${gecen} geçti, ${kalan} başarısız.`);
  if (kalan > 0) process.exitCode = 1;
} finally {
  await vite.close();
}
