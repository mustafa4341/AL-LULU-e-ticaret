/**
 * AL LULU HOME — GİB belgesi (UBL-TR XML / ZIP) okuma, siparişle eşleştirme ve doğrulama; web ödemede ayrı fatura adresi.
 * Sentetik belgelerle; GİB'e ve canlı veriye dokunmaz. Çalıştırma: node tests/fatura-belge.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

for (const k of Object.keys(process.env)) if (/^(SUPABASE|TRENDYOL|HEPSIBURADA|PAYTR|SMTP|CRON|ZAMANLAYICI|PAZARYERI|VERCEL)/.test(k)) delete process.env[k];
process.env.VERI_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'fatura-belge-'));
process.env.TZ = 'Europe/Istanbul';
const kok = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(pathToFileURL(path.join(kok, 'package.json')).href);
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const vite = await createServer({ root: kok, logLevel: 'error', server: { middlewareMode: true }, appType: 'custom' });
let gecen = 0; let kalan = 0;
async function test(ad, fn) { try { await fn(); gecen++; console.log(`  PASS  ${ad}`); } catch (e) { kalan++; console.error(`  FAIL  ${ad}\n        → ${e.stack}`); } }

try {
  const fb = await vite.ssrLoadModule('/src/lib/faturaBelge.ts');
  const fm = await vite.ssrLoadModule('/src/lib/faturaMerkezi.ts');
  const fd = await vite.ssrLoadModule('/src/lib/finansDepo.ts');
  const ts = await vite.ssrLoadModule('/src/lib/tasiyici.ts');
  const finansMod = await vite.ssrLoadModule('/src/lib/finans.ts');
  const sema = await vite.ssrLoadModule('/src/lib/sema.ts');
  const finansYap = (ek = {}) => finansMod.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [], tasiyicilar: [{ ...ts.VARSAYILAN_TASIYICILAR[0], dogrulama: { tarih: '2026-11-01T00:00:00Z', belge: 'T' } }], ...ek });
  const py = (o = {}) => ({
    id: 'trendyol-' + (o.paketNo ?? '900'), kanal: 'trendyol', siparisNo: '11861062951', paketNo: '900', tarih: '2026-11-10T09:00:00Z', durum: 'kargoda', hamDurum: '',
    musteri: 'Ayşe Yılmaz', il: 'İstanbul', ilce: 'Kadıköy', toplam: 1429900, kaynak: 'api', stokDisi: false, ilkAktarim: '2026-11-10', sonAktarim: '2026-11-10', surum: 0,
    kargoFirma: 'DHL eCommerce Marketplace', gecmis: [{ tarih: '2026-11-11T08:00:00Z', durum: 'kargoda' }],
    fatura: { ad: 'Ayşe Yılmaz', adres: 'Moda Cad. 5', il: 'İstanbul', ilce: 'Kadıköy' },
    kalemler: [{ anahtar: 'k1', stok: 'dusuldu', dusulen: 1, eksik: 0, durum: 'kargoda', urunId: 'u1', ad: 'Düdüklü Tencere', adet: 1, tutar: 1429900, kdvOrani: 20 }],
    ...o,
  });
  const adaylar = (f, p) => fm.faturaAdaylari(f ?? finansYap(), [], p ?? [py()], undefined, Date.parse('2026-11-12T12:00:00Z'));
  const IMZA = '<ds:Signature><ds:SignedInfo/><ds:SignatureValue>' + 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo'.repeat(3) + '</ds:SignatureValue></ds:Signature>';
  const xml = (o = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="x" xmlns:cbc="y" xmlns:ext="z" xmlns:ds="w">
  <ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent>${o.imza === false ? '' : IMZA}</ext:ExtensionContent></ext:UBLExtension></ext:UBLExtensions>
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID><cbc:CustomizationID>TR1.2</cbc:CustomizationID>
  <cbc:ProfileID>${o.profil ?? 'EARSIVFATURA'}</cbc:ProfileID>
  <cbc:ID>${o.no ?? 'GIB2026000000123'}</cbc:ID>
  <cbc:UUID>${o.ettn ?? '5f0c3e2a-1b2c-4d3e-8f90-123456789abc'}</cbc:UUID>
  <cbc:IssueDate>${o.tarih ?? '2026-11-11'}</cbc:IssueDate>
  <cbc:InvoiceTypeCode>${o.tip ?? 'SATIS'}</cbc:InvoiceTypeCode>
  <cbc:Note>${o.not ?? 'Bu satış internet üzerinden yapılmıştır. Trendyol sipariş no: 11861062951 · paket no: 900.'}</cbc:Note>
  ${o.siparis === false ? '' : `<cac:OrderReference><cbc:ID>${o.siparisNo ?? '11861062951'}</cbc:ID><cbc:IssueDate>2026-11-10</cbc:IssueDate></cac:OrderReference>`}
  <cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">${o.saticiVkn ?? '1234567890'}</cbc:ID></cac:PartyIdentification></cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="TCKN">${o.alici ?? '11111111111'}</cbc:ID></cac:PartyIdentification><cac:Person><cbc:FirstName>Ayşe</cbc:FirstName><cbc:FamilyName>Yılmaz</cbc:FamilyName></cac:Person></cac:Party></cac:AccountingCustomerParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="TRY">${o.kdv ?? '2383.17'}</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="TRY">11915.83</cbc:TaxExclusiveAmount><cbc:PayableAmount currencyID="TRY">${o.toplam ?? '14299.00'}</cbc:PayableAmount></cac:LegalMonetaryTotal>
  <cac:InvoiceLine><cbc:ID>1</cbc:ID><cac:TaxTotal><cbc:TaxAmount currencyID="TRY">9.99</cbc:TaxAmount></cac:TaxTotal></cac:InvoiceLine>
</Invoice>`;
  /** Küçük ZIP yazıcı (test için): bir kaydı deflate, birini depolanmış yazar */
  const zip = (kayitlar) => {
    const yerel = []; const merkez = []; let ofset = 0;
    for (const [ad, veri, sikistir] of kayitlar) {
      const v = Buffer.from(veri); const s = sikistir ? zlib.deflateRawSync(v) : v; const a = Buffer.from(ad);
      const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(sikistir ? 8 : 0, 8); h.writeUInt32LE(s.length, 18); h.writeUInt32LE(v.length, 22); h.writeUInt16LE(a.length, 26);
      const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(sikistir ? 8 : 0, 10); c.writeUInt32LE(s.length, 20); c.writeUInt32LE(v.length, 24); c.writeUInt16LE(a.length, 28); c.writeUInt32LE(ofset, 42);
      yerel.push(h, a, s); merkez.push(c, a); ofset += 30 + a.length + s.length;
    }
    const m = Buffer.concat(merkez); const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(kayitlar.length, 8); e.writeUInt16LE(kayitlar.length, 10); e.writeUInt32LE(m.length, 12); e.writeUInt32LE(ofset, 16);
    return Buffer.concat([...yerel, m, e]);
  };

  await test('XML okunur: numara, ETTN, tarih, profil, alıcı kimliği, sipariş no, toplam ve KDV (satır KDV’si karışmaz), imza', () => {
    const b = fb.satisBelgesiOku(xml());
    assert.equal(b.no, 'GIB2026000000123'); assert.equal(b.ettn, '5f0c3e2a-1b2c-4d3e-8f90-123456789abc');
    assert.equal(b.tarih, '2026-11-11'); assert.equal(b.profil, 'EARSIVFATURA'); assert.equal(b.aliciKimlik, '11111111111');
    assert.equal(b.siparisNo, '11861062951'); assert.equal(b.toplam, 1429900); assert.equal(b.kdv, 238317);
    assert.equal(b.imzali, true); assert.equal(fb.satisBelgesiOku(xml({ imza: false })).imzali, false);
    assert.throws(() => fb.satisBelgesiOku('<!DOCTYPE x [<!ENTITY a "b">]><Invoice/>'), /güvenli değil/);
    assert.throws(() => fb.satisBelgesiOku('<Liste/>'), /UBL-TR/);
  });

  await test('ZIP: portal çıktısındaki XML (depolanmış ya da sıkıştırılmış) okunur; HTML atlanır; PDF/başka dosya reddedilir', () => {
    const z = zip([['fatura.html', '<html></html>', true], ['5f0c.xml', xml(), true], ['ikinci.xml', xml({ no: 'GIB2026000000124' }), false]]);
    const l = fb.belgeXmlleri('indir.zip', z);
    assert.equal(l.length, 2);
    assert.equal(fb.satisBelgesiOku(l[1]).no, 'GIB2026000000124');
    assert.throws(() => fb.belgeXmlleri('fatura.pdf', Buffer.from('%PDF-1.4')), /XML ya da ZIP değil/);
  });

  await test('Eşleştirme: sipariş numarasıyla; birden fazla pakette paket no ile; belirsizse eşleştirilmez', () => {
    const l = adaylar();
    assert.equal(fb.belgeEslestir(fb.satisBelgesiOku(xml()), l).aday.anahtar, 'trendyol:trendyol-900');
    const iki = adaylar(undefined, [py({ paketNo: '901', id: 'trendyol-901' }), py({ paketNo: '902', id: 'trendyol-902' })]);
    const b = fb.satisBelgesiOku(xml({ not: 'Trendyol sipariş no: 11861062951 · paket no: 902.' }));
    assert.equal(fb.belgeEslestir(b, iki).aday.kayit, 'trendyol-902');
    const belirsiz = fb.belgeEslestir(fb.satisBelgesiOku(xml({ not: 'Trendyol sipariş no: 11861062951.' })), iki);
    assert.equal(belirsiz.aday, undefined, 'iki paket aynı tutarda: hangisi olduğu belirsiz');
    const yok = fb.belgeEslestir(fb.satisBelgesiOku(xml({ siparis: false, not: 'x', alici: '22222222222' })), l);
    assert.equal(yok.aday, undefined);
    const yakin = fb.belgeEslestir(fb.satisBelgesiOku(xml({ siparis: false, not: 'x' })), l);
    assert.equal(yakin.aday.anahtar, 'trendyol:trendyol-900', 'sipariş no yoksa alıcı + tutar + tarihle tek aday');
  });

  await test('Doğrulama: imzasız, başka alıcı, farklı tutar/KDV, iade belgesi, ileri tarih, başka satıcı engellenir; doğru belge geçer', () => {
    const a = adaylar()[0];
    assert.deepEqual(fb.belgeDogrula(fb.satisBelgesiOku(xml()), a, { bugun: '2026-11-12' }).engeller, []);
    const dene = (o, beklenen, ek = {}) => assert.match(fb.belgeDogrula(fb.satisBelgesiOku(xml(o)), a, { bugun: '2026-11-12', ...ek }).engeller.join(' '), beklenen);
    dene({ imza: false }, /imza yok/);
    dene({ alici: '22222222222' }, /alıcı kimliği/);
    assert.doesNotMatch(fb.belgeDogrula(fb.satisBelgesiOku(xml({ alici: '12345678950' })), a, { bugun: '2026-11-12' }).engeller.join(' '), /12345678950/, 'kimlik no mesajda açık yazılmaz');
    dene({ toplam: '14300.00' }, /toplamı/);
    dene({ kdv: '2000.00' }, /KDV/);
    dene({ tip: 'IADE' }, /satış faturası/);
    dene({ tarih: '2026-11-20' }, /ileri/);
    dene({ tarih: '2026-11-01' }, /sipariş tarihinden önce/);
    dene({ no: 'TASLAK-1' }, /GİB biçiminde değil/);
    dene({}, /satıcı VKN/, { saticiVkn: '9999999999' });
    assert.ok(fb.belgeDogrula(fb.satisBelgesiOku(xml()), a, { bugun: '2026-11-12', saticiVkn: '1234567890' }).engeller.length === 0);
  });

  await test('Kayıt: belge faturayı oluşturur, XML arşivlenir; aynı belge başka siparişe yazılamaz; geçici TY- numarası gerçek numarayla değişir (izli)', async () => {
    const a = adaylar()[0];
    const g = { kanal: a.kanal, kayit: a.kayit, siparisNo: a.siparisNo, alici: 'Ayşe', matrah: a.toplam.matrah, kdv: a.toplam.kdv, toplam: a.toplam.genel, no: 'GIB2026000000123', ettn: '5f0c3e2a-1b2c-4d3e-8f90-123456789abc', tarih: '2026-11-11', profil: 'EARSIVFATURA', xml: xml() };
    const k = await fd.faturaBelgesiKaydet(g);
    assert.equal(k.belge.imzali, true); assert.equal(k.ettn, g.ettn);
    assert.equal(k.iletim.durum, 'bekliyor', 'PDF eklenmeden iletim başlamaz');
    assert.match((await fd.faturaXmlOku(k.id)).toString(), /GIB2026000000123/);
    await assert.rejects(() => fd.faturaBelgesiKaydet({ ...g, kayit: 'trendyol-999', siparisNo: '999' }), /başka bir siparişin/);
    await assert.rejects(() => fd.faturaKaydet({ kanal: 'web', kayit: 'AL-1', siparisNo: 'AL-1', no: 'GIB2026000000777', tarih: '2026-11-11', alici: 'x', matrah: 1, kdv: 0, toplam: 1, ettn: g.ettn }), /ETTN/);
    // Trendyol'dan gelen geçici numaralı kayıt: gerçek belge yüklenince numarası düzelir
    const t = await fd.faturaKaydet({ kanal: 'trendyol', kayit: 'trendyol-950', siparisNo: '950', no: 'TY-950', tarih: '2026-11-11', alici: 'x', matrah: 1, kdv: 0, toplam: 1 });
    const t2 = await fd.faturaBelgesiKaydet({ ...g, kayit: 'trendyol-950', siparisNo: '950', no: 'GIB2026000000950', ettn: '6f0c3e2a-1b2c-4d3e-8f90-123456789abc' });
    assert.equal(t2.id, t.kayit.id); assert.equal(t2.no, 'GIB2026000000950');
    assert.equal(t2.duzeltmeler.at(-1).eski, 'TY-950');
  });

  await test('Web ödeme: ayrı fatura adresinde alıcı adı, il ve ilçe faturaya ayrı alanlardan gelir; eski siparişler bozulmaz', () => {
    const web = (fatura) => ({ no: 'AL-9', token: 't', tarih: '2026-11-10T09:00:00Z', durum: 'odendi', musteri: { ad: 'Mehmet', soyad: 'Kaya', tel: '05550000000' }, teslimat: { il: 'Ankara', ilce: 'Çankaya', adres: 'Atatürk Blv. 1' },
      fatura: { tip: 'bireysel', ...fatura }, kalemler: [{ tip: 'urun', id: 'u1', ad: 'Tava', adet: 1, birimFiyat: 1000, indirim: 0, toplam: 1000, parcalar: [] }], urunlerToplami: 1000, setIndirimi: 0, sepetIndirimi: 0, kargo: 0, toplam: 1000,
      stokDusuldu: true, paytr: { ref: 'AL' + '0'.repeat(32), test: false, beklemeBitis: 0, sonuc: 'odendi' }, gecmis: [] });
    const a = fm.faturaAdaylari(finansYap(), [web({ ad: 'Zeynep Kaya', adres: 'Bağdat Cad. 9', il: 'İstanbul', ilce: 'Kadıköy' })], [], undefined)[0];
    assert.deepEqual([a.alici.ad, a.alici.adres, a.alici.il, a.alici.ilce, a.adresFarkli], ['Zeynep Kaya', 'Bağdat Cad. 9', 'İstanbul', 'Kadıköy', true]);
    const eski = fm.faturaAdaylari(finansYap(), [web({ adres: 'Fatura Mah. 5 Nilüfer/Bursa' })], [], undefined)[0];
    assert.deepEqual([eski.alici.ad, eski.alici.il], ['Mehmet Kaya', undefined], 'eski siparişte il adres metninin içinde kalır, teslimat ili yazılmaz');
    const ayni = fm.faturaAdaylari(finansYap(), [web({})], [], undefined)[0];
    assert.deepEqual([ayni.alici.il, ayni.adresFarkli], ['Ankara', false]);
    assert.equal(sema.faturaAdresMetni({ tip: 'bireysel', adres: 'Bağdat Cad. 9', il: 'İstanbul', ilce: 'Kadıköy' }), 'Bağdat Cad. 9, Kadıköy / İstanbul');
    assert.equal(sema.faturaAdresMetni({ tip: 'bireysel' }), undefined);
    const s = sema.SiparisSema.shape.fatura.parse({ tip: 'bireysel', adres: 'A', ad: 'B', il: 'C', ilce: 'D' });
    assert.deepEqual([s.ad, s.il, s.ilce], ['B', 'C', 'D'], 'sipariş kaydı yeni alanları saklar');
  });

  await test('e-Fatura: kurumsal alıcıda teyit yoksa ya da alıcı kayıtlı ve işletme e-Fatura kullanıcısıysa onay engellenir', () => {
    const kur = py({ fatura: { firma: 'Ö Ltd', ad: 'Ö Ltd', vergiNo: '6080712084', vergiDairesi: 'X', adres: 'A', il: 'İstanbul', ilce: 'Kadıköy' } });
    const kod = (f) => adaylar(f, [kur])[0].taslak.kontroller.filter((x) => x.seviye === 'engel').map((x) => x.kod);
    assert.ok(kod().includes('efatura-teyit'));
    const t = (ef, isl) => finansYap({ faturaAyar: isl === undefined ? {} : { efaturaKullanicisi: isl }, faturaTaslaklari: [{ anahtar: 'trendyol:trendyol-900', duzeltme: { efatura: ef } }] });
    assert.ok(!kod(t('kayitli-degil')).some((k) => k.startsWith('efatura')));
    assert.ok(kod(t('kayitli')).includes('efatura-gerekli'), 'işletme durumu bilinmiyorsa temkinli');
    assert.ok(kod(t('kayitli', true)).includes('efatura-gerekli'));
    assert.ok(!kod(t('kayitli', false)).includes('efatura-gerekli'), 'işletme e-Fatura kullanıcısı değilse e-Arşiv');
  });

  await test('Ödeme şekli varsayılmaz: pazaryerinde yalnız aracı yazılır; süre kargoya verilişten sayılır', () => {
    const a = adaylar()[0];
    assert.equal(a.internet.odemeSekli, 'Ödeme aracısı: Trendyol');
    const gec = fm.faturaAdaylari(finansYap(), [], [py({ gecmis: [{ tarih: '2026-11-03T08:00:00Z', durum: 'kargoda' }] })], undefined, Date.parse('2026-11-12T12:00:00Z'))[0];
    assert.ok(gec.taslak.kontroller.some((k) => k.kod === 'sure' && /kargoya verildi/.test(k.mesaj) && /dolmuş/.test(k.mesaj)));
  });
  await test('İade/iptal: fatura kesildikten sonra iptal/iade "belge gerekli"; resmî belge kaydedilince kapanır; fatura silinmez', async () => {
    const fatura = (kayit, ek = {}) => ({ id: '44444444-4444-4444-8444-44444444444' + kayit.slice(-1), kanal: 'trendyol', kayit, siparisNo: '1', no: 'GIB202600000000' + kayit.slice(-1), tarih: '2026-11-11', alici: 'A', matrah: 1, kdv: 0, toplam: 1429900, olusturma: '2026-11-11T10:00:00Z', ...ek });
    const iptalPaket = py({ id: 'trendyol-1', paketNo: '1', kalemler: [{ anahtar: 'k1', stok: 'geri-alindi', dusulen: 0, eksik: 0, durum: 'iptal', urunId: 'u1', ad: 'Tencere', adet: 1, tutar: 1429900, kdvOrani: 20 }] });
    const a = adaylar(finansYap({ faturalar: [fatura('trendyol-1')] }), [iptalPaket])[0];
    assert.equal(a.taslak.durum, 'iade-gerekli'); assert.equal(a.iade.tur, 'tam');
    const kapandi = adaylar(finansYap({ faturalar: [fatura('trendyol-1', { iadeIslemleri: [{ tarih: '2026-11-12T00:00:00Z', tur: 'tam', yontem: 'gider-pusulasi' }] })] }), [iptalPaket])[0];
    assert.notEqual(kapandi.taslak.durum, 'iade-gerekli');
    const kismi = py({ id: 'trendyol-2', paketNo: '2', kalemler: [{ anahtar: 'k1', stok: 'dusuldu', dusulen: 2, eksik: 0, durum: 'teslim-edildi', urunId: 'u1', ad: 'Tencere', adet: 2, tutar: 1429900, kdvOrani: 20, iadeAdet: 1 }] });
    const k = adaylar(finansYap({ faturalar: [fatura('trendyol-2')] }), [kismi])[0];
    assert.equal(k.iade.tur, 'kismi'); assert.equal(k.taslak.durum, 'iade-gerekli');
    // Fatura kesilmeden iptal: aday listeden çıkar (faturalanmaz)
    assert.equal(adaylar(finansYap(), [iptalPaket]).length, 0);
    const kayit = await fd.faturaKaydet({ kanal: 'trendyol', kayit: 'trendyol-3', siparisNo: '3', no: 'GIB2026000000003', tarih: '2026-11-11', alici: 'x', matrah: 100, kdv: 20, toplam: 120 });
    await assert.rejects(() => fd.faturaIadeKaydet(kayit.kayit.id, { tur: 'kismi', yontem: 'gider-pusulasi', tutar: 500 }), /aşamaz/);
    const g = await fd.faturaIadeKaydet(kayit.kayit.id, { tur: 'tam', yontem: 'iade-faturasi', belgeNo: 'ABC2026000000001' });
    assert.equal(g.iadeIslemleri.length, 1); assert.equal(g.iptal, false, 'fatura iptal edilmez, silinmez');
  });

  await test('İade tekrarında tek kayıt kalır; toplam, KDV ve belge tarihi faturayla doğrulanır', async () => {
    const kayit = await fd.faturaKaydet({ kanal: 'web', kayit: 'p0-iade', siparisNo: 'p0-iade', no: 'GIB2026000000321', tarih: '2026-11-10', alici: 'Test', matrah: 10_000, kdv: 2_000, toplam: 12_000 });
    const id = kayit.kayit.id;
    const kismi = { tur: 'kismi', yontem: 'iade-faturasi', belgeNo: 'IADE-1', belgeTarihi: '2026-11-11', tutar: 6_000, kdv: 1_000 };
    await assert.rejects(() => fd.faturaIadeKaydet(id, { ...kismi, belgeTarihi: '2026-11-09' }), /fatura tarihi/);
    await assert.rejects(() => fd.faturaIadeKaydet(id, { ...kismi, belgeTarihi: undefined }), /KDV için belge/);
    const tekrarlar = await Promise.all([
      fd.faturaIadeKaydet(id, kismi),
      fd.faturaIadeKaydet(id, { ...kismi, belgeNo: ' iade-1 ' }),
    ]);
    assert.deepEqual(tekrarlar.map((x) => x.iadeIslemleri.length), [1, 1]);
    await assert.rejects(() => fd.faturaIadeKaydet(id, { ...kismi, tutar: 5_000 }), /zaten farklı/);
    await assert.rejects(() => fd.faturaIadeKaydet(id, { ...kismi, belgeNo: 'IADE-2', tutar: 6_001 }), /aşamaz/);
    await assert.rejects(() => fd.faturaIadeKaydet(id, { ...kismi, belgeNo: 'IADE-2', kdv: 1_001 }), /KDV için belge/);
    const tamam = await fd.faturaIadeKaydet(id, { ...kismi, belgeNo: 'IADE-2', tur: 'tam', tutar: undefined });
    assert.equal(tamam.iadeIslemleri.length, 2);
    assert.equal(tamam.iadeIslemleri[1].belgeTarihi, '2026-11-11');
    await assert.rejects(() => fd.faturaIadeKaydet(id, { ...kismi, belgeNo: 'IADE-3' }), /tam iade belgesi/);
    await assert.rejects(() => fd.faturaGuncelle(id, (x) => { x.iptal = true; x.iptalTarihi = '2026-11-09'; }), /iptal tarihini/);
    assert.equal((await fd.finansOku()).faturalar.find((x) => x.id === id).iptal, false);
  });

  await test('GİB aktarım kilidi (sunucuda): onay geçersizse ya da başka cihazdan gönderildiyse aktarım başlamaz; "yine de gönder" ile açılır', async () => {
    const ft = await vite.ssrLoadModule('/src/lib/faturaTaslak.ts');
    const p = py({ id: 'trendyol-77', paketNo: '77', siparisNo: '77' });
    const a = adaylar(undefined, [p])[0];
    assert.equal((await fd.faturaTaslagiGibBaslat(a.anahtar, a.taslak.ozet, false)).tamam, false, 'onaysız taslak aktarılamaz');
    await fd.faturaTaslagiOnayla(a.anahtar, { ozet: a.taslak.ozet, icerik: ft.taslakIcerigi(a), beklenenDuzeltme: '{}' });
    assert.equal((await fd.faturaTaslagiGibBaslat(a.anahtar, 'x'.repeat(64), false)).tamam, false, 'eski özetle (değişmiş taslak) aktarılamaz');
    assert.equal((await fd.faturaTaslagiGibBaslat(a.anahtar, a.taslak.ozet, false)).tamam, true);
    const ikinci = await fd.faturaTaslagiGibBaslat(a.anahtar, a.taslak.ozet, false);
    assert.equal(ikinci.tamam, false); assert.match(ikinci.neden, /başka bir sekme ya da cihaz/);
    assert.equal((await fd.faturaTaslagiGibBaslat(a.anahtar, a.taslak.ozet, true)).tamam, true, 'kullanıcı portalda kontrol edip zorlayabilir');
    await fd.faturaTaslagiGibSonucu(a.anahtar, { durum: 'taslak', ettn: '77777777-7777-4777-8777-777777777777', belgeNo: 'GIB2026000000077', ozet: a.taslak.ozet });
    assert.match((await fd.faturaTaslagiGibBaslat(a.anahtar, a.taslak.ozet, false)).neden, /zaten belge var/);
    const f = await fd.finansOku();
    assert.equal(adaylar(finansYap({ faturaTaslaklari: f.faturaTaslaklari }), [p])[0].taslak.durum, 'gib');
    // 07.12: onay sonradan değişirse (ör. alıcı adı düzeltildi) portalda ESKİ taslak durur → "silindi" kaydedilmeden yeniden aktarılmaz
    await fd.faturaTaslagiDuzelt(a.anahtar, { duzeltme: { ad: 'Ayşe Yenice' }, degisenler: [{ alan: 'ad', eski: 'Ayşe Yenice Yenice', yeni: 'Ayşe Yenice' }], neden: 'Fatura adında soyadı iki kez yazılmış' });
    const a2 = adaylar(finansYap({ faturaTaslaklari: (await fd.finansOku()).faturaTaslaklari }), [p])[0];
    assert.notEqual(a2.taslak.ozet, a.taslak.ozet);
    await fd.faturaTaslagiOnayla(a2.anahtar, { ozet: a2.taslak.ozet, icerik: ft.taslakIcerigi(a2), beklenenDuzeltme: JSON.stringify(a2.taslak.kayit.duzeltme) });
    assert.match((await fd.faturaTaslagiGibBaslat(a2.anahtar, a2.taslak.ozet, false)).neden, /önceki onaydan kalma/);
    // Sipariş iptal edilirse GİB taslağı "sahipsiz" kalır; portalda silindiği kaydedilir
    await fd.faturaTaslagiGibSilindi(a.anahtar);
    assert.equal((await fd.finansOku()).faturaTaslaklari.find((x) => x.anahtar === a.anahtar).gib.durum, 'silindi');
    assert.equal((await fd.faturaTaslagiGibBaslat(a2.anahtar, a2.taslak.ozet, false)).tamam, true, 'portalda silindi kaydından sonra düzeltilmiş taslak aktarılabilir');
  });

  await test('STAB01-GIB-01 Sonucu dönmemiş (gonderiliyor) aktarım 30 dk geçse bile kendiliğinden yeniden gönderilmez; turuncu uyarı verir ve fatura kaydı düşünce kapanır', async () => {
    const ft = await vite.ssrLoadModule('/src/lib/faturaTaslak.ts');
    const p = py({ id: 'trendyol-88', paketNo: '88', siparisNo: '11900000088' });
    const a = adaylar(undefined, [p])[0];
    await fd.faturaTaslagiOnayla(a.anahtar, { ozet: a.taslak.ozet, icerik: ft.taslakIcerigi(a), beklenenDuzeltme: '{}' });
    assert.equal((await fd.faturaTaslagiGibBaslat(a.anahtar, a.taslak.ozet, false)).tamam, true);

    // 48 saat önceki 'gonderiliyor' kaydı taklit edilir (04-05.12 canlı durumu)
    const hamYol = path.join(process.env.VERI_KLASORU, 'finans', 'kayitlar.json');
    const ham = JSON.parse(fs.readFileSync(hamYol, 'utf8'));
    const tk = ham.faturaTaslaklari.find((x) => x.anahtar === a.anahtar);
    tk.gib.tarih = '2026-11-08T08:00:00.000Z';
    fs.writeFileSync(hamYol, JSON.stringify(ham));
    const yeniZaman = new Date(Date.now() + 5000);
    fs.utimesSync(hamYol, yeniZaman, yeniZaman);

    const yeniden = await fd.faturaTaslagiGibBaslat(a.anahtar, a.taslak.ozet, false);
    assert.equal(yeniden.tamam, false, '48 saat geçse bile belirsiz gonderiliyor kaydı zorla=false iken yeniden aktarılmamalı');

    const aGuncel = adaylar(finansYap({ faturaTaslaklari: (await fd.finansOku()).faturaTaslaklari }), [p])[0];
    const rozet = ft.taslakDurumBilgisi(aGuncel.taslak);
    assert.equal(rozet.ton, 'turuncu', 'sonucu dönmemiş aktarım mavi Onaylandı yerine turuncu uyarı göstermeli');

    // Siparişe TY- geçici faturası kaydedildiğinde askıdaki gonderiliyor taslağı kapatılmalı
    await fd.faturaKaydet({
      kanal: 'trendyol', kayit: 'trendyol-88', siparisNo: '11900000088', no: 'TY-88',
      tarih: '2026-11-11', alici: 'Ayşe Yılmaz', matrah: a.toplam.matrah, kdv: a.toplam.kdv, toplam: a.toplam.genel,
    });
    const sonFinans = await fd.finansOku();
    const sonTaslak = sonFinans.faturaTaslaklari.find((x) => x.anahtar === a.anahtar);
    assert.notEqual(sonTaslak?.gib?.durum, 'gonderiliyor', 'faturası kaydedilmiş siparişte askıda gonderiliyor kalmamalı');
  });

  await test('STAB01-GIB-02 Toplu ZIP (XML+PDF) ayrıştırma, TY-/HB- geçici fatura yükseltme, ETTN/alıcı adı eşleştirme ve belirsiz eşleşme engeli', () => {
    const sahtePdf = Buffer.from('%PDF-1.4\n1 0 obj << /Title (GIB2026000000801) >> endobj\n%%EOF');
    const z = zip([
      ['GIB2026000000801.xml', xml({ no: 'GIB2026000000801', ettn: '80100000-1111-4222-8333-444444444444', siparis: false, not: 'e-Arşiv' }), true],
      ['GIB2026000000801.pdf', sahtePdf, false],
      ['goruntu.html', '<html></html>', true],
    ]);
    const ayiklanan = fb.arsivDosyalariAyikla('toplu-arsiv.zip', z);
    assert.equal(ayiklanan.xmller.length, 1);
    assert.equal(ayiklanan.pdfler.length, 1);

    // p1: TY-801 geçici fatura kaydı olan sipariş (Ayşe Yılmaz); p2: aynı tutar ve genel TCKN ama farklı alıcı (Mehmet Demir)
    const p1 = py({ id: 'trendyol-801', paketNo: '801', siparisNo: '11900000801', musteri: 'Ayşe Yılmaz', fatura: { ad: 'Ayşe Yılmaz', adres: 'Moda 1', il: 'İstanbul', ilce: 'Kadıköy' } });
    const p2 = py({ id: 'trendyol-802', paketNo: '802', siparisNo: '11900000802', musteri: 'Mehmet Demir', fatura: { ad: 'Mehmet Demir', adres: 'Bahariye 2', il: 'İstanbul', ilce: 'Kadıköy' } });
    const geciciFatura = {
      id: '88888888-8888-4888-8888-888888888801', kanal: 'trendyol', kayit: 'trendyol-801', siparisNo: '11900000801',
      no: 'TY-801', tarih: '2026-11-11', alici: 'Ayşe Yılmaz', matrah: 1191583, kdv: 238317, toplam: 1429900,
      olusturma: '2026-11-11T10:00:00Z', iletim: { durum: 'gonderildi' }, iptal: false, duzeltmeler: [], iadeIslemleri: [],
    };
    const liste = adaylar(finansYap({ faturalar: [geciciFatura] }), [p1, p2]);
    const belge = fb.satisBelgesiOku(ayiklanan.xmller[0]);
    const eslesme = fb.belgeEslestir(belge, liste);
    assert.equal(eslesme.aday?.kayit, 'trendyol-801', 'TY- geçici kaydı olan sipariş alıcı adı + tutar + tarih ile güvenle eşleşmeli');

    // Aynı alıcı adı + aynı tutar + aynı tarihte iki farklı sipariş varsa (sipariş no ve ETTN yokken) ASLA otomatik bağlanmaz
    const p3 = py({ id: 'trendyol-803', paketNo: '803', siparisNo: '11900000803', musteri: 'Ayşe Yılmaz', fatura: { ad: 'Ayşe Yılmaz', adres: 'Moda 1', il: 'İstanbul', ilce: 'Kadıköy' } });
    const belirsizListe = adaylar(finansYap({ faturalar: [geciciFatura] }), [p1, p3]);
    assert.equal(fb.belgeEslestir(belge, belirsizListe).aday, undefined, 'iki aynı alıcılı aday varken otomatik bağlanmamalı');

    // ETTN eklenti tarafından taslağa kaydedilmişse belirsizliği kesin olarak çözer
    const ettnliListe = adaylar(finansYap({
      faturaTaslaklari: [{ anahtar: 'trendyol:trendyol-803', gib: { durum: 'taslak', tarih: '2026-11-11T09:00:00Z', ozet: 'a'.repeat(64), ettn: '80100000-1111-4222-8333-444444444444', belgeNo: 'GIB2026000000801' } }],
    }), [p1, p3]);
    assert.equal(fb.belgeEslestir(belge, ettnliListe).aday?.kayit, 'trendyol-803', 'kayıtlı ETTN/belgeNo kesin eşleşmeli');

    // PDF eşleştirme: fatura numarası dosya adında/içeriğinde varsa tekil faturaya bağlanır, eşleşmiyorsa reddeder
    const guncelFaturalar = [{ ...geciciFatura, no: 'GIB2026000000801', ettn: '80100000-1111-4222-8333-444444444444' }];
    assert.equal(fb.pdfFaturaEslestir('GIB2026000000801.pdf', sahtePdf, guncelFaturalar).fatura?.id, geciciFatura.id);
    assert.equal(fb.pdfFaturaEslestir('rastgele-dosya.pdf', Buffer.from('%PDF-1.4\n%%EOF'), guncelFaturalar).fatura, undefined);
  });
} finally {
  await vite.close();
}
console.log(`\n${gecen} geçti, ${kalan} kaldı`);
process.exit(kalan ? 1 : 0);
