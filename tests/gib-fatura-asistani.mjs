import { test, bitir, yukle, assert, disIstekler } from './qa04/_ortam.mjs';

const FB = await yukle('/src/lib/faturaBelge.ts');
const FD = await yukle('/src/lib/finansDepo.ts');
const FI = await yukle('/src/lib/faturaIlet.ts');
const FA = await yukle('/src/lib/faturaArsiv.ts');
const FF = await yukle('/src/pages/yonetim/finans/fatura-dosya.ts');
const { zipOlustur } = await yukle('/src/lib/finansArsiv.ts');
const { faturaImzasiGecerli } = await yukle('/src/lib/faturaBaglantisi.ts');
const { gibOnayliBelgeDogrula } = await yukle('/src/lib/gibOnayliBelge.ts');
const ettn = 'aaaaaaaa-0000-4000-8000-000000000001';
const b = { no: 'GIB2026000000011', ettn, tarih: '2026-12-06', notlar: [], imzali: true, satirlar: [], kdv: 200, toplam: 1200, matrah: 1000, aliciKimlik: '11111111111', aliciAd: 'Ayşe Yılmaz' };
const a = { anahtar: 'trendyol:1', kanal: 'trendyol', siparisNo: '111', paketNo: '101', tarih: '2026-12-05',
  alici: { tip: 'bireysel', ad: 'Ayşe Yılmaz' }, toplam: { matrah: 1000, kdv: 200, genel: 1200 }, satirlar: [{ ad: 'Tencere', adet: 1, haric: 1000, kdv: 200, kdvOrani: 20 }], taslak: {} };

await test('GIB-ARSIV-01', 'Belge kimliği ve kesin referanslar çelişirse ya da aynı sipariş birden fazla pakete ayrılmışsa durur', async () => {
  const ayni = { ...a, anahtar: 'trendyol:2', paketNo: '102' };
  assert.throws(() => FB.belgeArsivHedefi(b, [a, ayni]), /referansı bulunamadı/);
  assert.throws(() => FB.belgeArsivHedefi({ ...b, siparisNo: '111' }, [a, ayni]), /birden fazla/);
  assert.equal(FB.belgeArsivHedefi({ ...b, notlar: ['Trendyol siparişi: 111 · Paket no: 102'] }, [a, ayni]), ayni);
  assert.throws(() => FB.belgeArsivHedefi({ ...b, notlar: ['Trendyol siparişi: 1111'] }, [a], a), /bu sipariş/);
  assert.throws(() => FB.belgeArsivHedefi({ ...b, notlar: ['Hepsiburada siparişi: 111'] }, [a], a), /bu sipariş/);
  const gib = { ...a, taslak: { kayit: { gib: { ettn, durum: 'taslak' } } } };
  assert.equal(FB.belgeArsivHedefi(b, [gib, ayni]), gib);
  assert.throws(() => FB.belgeArsivHedefi({ ...b, siparisNo: '1111' }, [gib, ayni]), /çelişiyor/);
});

await test('GIB-ARSIV-02', 'Genel TCKN, ürün, KDV ve imza alanı hataları ayrı ayrı yakalanır', async () => {
  const dogru = { ...b, satirlar: [{ ad: 'Tencere', adet: 1, matrah: 1000, kdv: 200, oran: 20 }] };
  assert.deepEqual(FB.belgeArsivKontrolu(dogru, a), []);
  assert.match(FB.belgeArsivKontrolu({ ...dogru, aliciAd: 'Başka Alıcı' }, a).join(' '), /alıcının adı/);
  assert.match(FB.belgeArsivKontrolu({ ...dogru, kdv: 120 }, a).join(' '), /KDV/);
  assert.match(FB.belgeArsivKontrolu({ ...dogru, imzali: false }, a).join(' '), /imza yok/);
  assert.match(FB.belgeArsivKontrolu({ ...dogru, satirlar: [{ ...dogru.satirlar[0], adet: 2 }] }, a).join(' '), /satır vergileri/);
});

await test('GIB-ARSIV-03', 'BOM dahil orijinal XML ve ZIP saklanır, çift işlem tek kayıt üreterek farklı baytları reddeder', async () => {
  const xml = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('<Invoice>Türkçe</Invoice>')]);
  const zip = zipOlustur([{ ad: 'fatura.xml', veri: xml }, { ad: 'fatura.html', veri: Buffer.from('<html>Görüntü</html>') }], true);
  assert.deepEqual(FB.belgeKaynaklari('belgeler.zip', zip).xmller, [xml]);
  assert.throws(() => FB.belgeKaynaklari('bozuk.zip', zip.subarray(0, zip.length - 1)), /ZIP/);
  assert.throws(() => FB.belgeKaynaklari('gecis.zip', zipOlustur([{ ad: '../fatura.xml', veri: xml }])), /güvensiz/);
  const g = { ...b, kanal: 'trendyol', kayit: '1', siparisNo: '111', paketNo: '101', alici: 'Ayşe Yılmaz', xml, zip, arsivle: true, urun: 'Çelik Tencere' };
  const [bir, iki] = await Promise.all([FD.faturaBelgesiKaydet(g), FD.faturaBelgesiKaydet(g)]);
  assert.equal(bir.id, iki.id);
  assert.equal(bir.otomatikIletimKapali, true);
  assert.equal((await FD.finansOku()).olaylar.filter((o) => o.islem.startsWith('fatura-gib-belgesi:')).length, 1);
  assert.deepEqual(await FD.faturaXmlOku(bir.id), xml);
  assert.deepEqual(await FD.faturaOrijinalZipOku(bir), zip);
  await assert.rejects(() => FD.faturaBelgesiKaydet({ ...g, xml: Buffer.from('<Invoice/>') }), /farklı XML/);
  await assert.rejects(() => FD.faturaBelgesiKaydet({ ...g, kayit: '2' }), /başka bir sipariş/);
  const arsiv = await FA.faturaArsivDosyalari([bir]);
  assert.equal(arsiv.dosyalar.length, 2);
  assert.ok(arsiv.dosyalar.every((d) => /2026\/12 - Aralık\/Trendyol/.test(d.ad) && !d.ad.includes('Ayşe')));
  assert.match(FA.faturaDosyaAdi(bir, 'xml', true), /^Ayşe_Yılmaz_.*Çelik_Tencere/);
  const url = new URL('https://alluluhome.com/yonetim/finans/fatura-dosya?xml=1&id=' + bir.id);
  assert.equal((await FF.GET({ url, locals: {} })).status, 403);
  const yanit = await FF.GET({ url, locals: { rol: 'muhasebeci' } });
  assert.equal(yanit.status, 200);
  assert.deepEqual(Buffer.from(await yanit.arrayBuffer()), xml);
  assert.match(yanit.headers.get('content-disposition'), /^attachment/);
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  await FD.faturaDosyaKaydet(bir.id, new File([pdf], 'orijinal-ad.pdf', { type: 'application/pdf' }));
  const pdfUrl = new URL('/yonetim/finans/fatura-dosya?indir=1&alici=1&id=' + bir.id, url);
  const pdfCevap = await FF.GET({ url: pdfUrl, locals: { rol: 'yonetici' } });
  const ad = decodeURIComponent(pdfCevap.headers.get('content-disposition'));
  assert.match(ad, /^attachment;.*Ayşe_Yılmaz_Trendyol_Çelik_Tencere_12TL_111_GIB2026000000011_/);
  assert.deepEqual(Buffer.from(await pdfCevap.arrayBuffer()), pdf);
  pdfUrl.searchParams.delete('alici');
  const alicisiz = await FF.GET({ url: pdfUrl, locals: { rol: 'yonetici' } });
  assert.doesNotMatch(decodeURIComponent(alicisiz.headers.get('content-disposition')), /Ayşe|Yılmaz/);
});

await test('GIB-ARSIV-04', 'Portalın aynı belgeye ait XML ve PDF’i tek işlemde arşivlenir; geçmiş veya eşleşmeyen PDF otomatik iletime girmez', async () => {
  const kimlik = { no: 'GIB2026000000013', ettn: 'bbbbbbbb-0000-4000-8000-000000000013' };
  const gun = '2026-12-06';
  const vkn = '1234567890';
  const aday = { ...a, kayit: 'birlikte', anahtar: 'trendyol:birlikte', siparisNo: '0013',
    taslak: { ozet: 'gib-ozeti', kayit: { gib: { durum: 'taslak', ettn: kimlik.ettn, ozet: 'gib-ozeti' } } } };
  const xml = Buffer.from('<Invoice><ID>' + kimlik.no + '</ID><UUID>' + kimlik.ettn + '</UUID><IssueDate>' + gun + '</IssueDate>'
    + '<AccountingSupplierParty><ID schemeID="VKN">' + vkn + '</ID></AccountingSupplierParty>'
    + '<AccountingCustomerParty><ID schemeID="TCKN">11111111111</ID><FirstName>Ayşe</FirstName><FamilyName>Yılmaz</FamilyName></AccountingCustomerParty>'
    + '<Note>Trendyol siparişi: 0013</Note><TaxTotal><TaxAmount>2</TaxAmount></TaxTotal>'
    + '<LegalMonetaryTotal><TaxExclusiveAmount>10</TaxExclusiveAmount><PayableAmount>12</PayableAmount></LegalMonetaryTotal>'
    + '<Signature><SignatureValue>' + 'A'.repeat(64) + '</SignatureValue></Signature></Invoice>');
  const pdf = Buffer.from('%PDF-1.5\n%%EOF\n');
  const dosya = (ad) => ({ ad: 'portal.zip', veri: zipOlustur([{ ad: kimlik.ettn + '.xml', veri: xml }, { ad, veri: pdf }]) });
  const portal = dosya(kimlik.no + '.pdf');
  const oku = (d, t = gun) => gibOnayliBelgeDogrula(d, kimlik, [aday], vkn, t);
  assert.throws(() => gibOnayliBelgeDogrula(portal, { ...kimlik, no: 'GIB2026000000014' }, [aday], vkn), /uyuşmuyor/);
  assert.equal(oku(dosya('baska.pdf')).girdi.portalPdf, undefined);
  assert.equal(oku(portal, '2026-12-07').girdi.arsivle, false, 'dün düzenlenip bugün indirilen panel taslağı iletime hazır');
  assert.equal(oku(portal, '2026-12-14').girdi.arsivle, true, '7 günden eski belge yalnız arşivlenir');
  assert.equal(oku(portal, '2026-12-05').girdi.arsivle, true, 'ileri tarihli belge iletilmez');
  assert.equal(gibOnayliBelgeDogrula(portal, kimlik, [aday], undefined, gun).girdi.arsivle, true);
  const donenTaslak = { ...aday, taslak: { ozet: 'gib-ozeti', kayit: { gib: { durum: 'gonderiliyor', ozet: 'gib-ozeti' } } } };
  assert.equal(gibOnayliBelgeDogrula(portal, kimlik, [donenTaslak], vkn, gun, { anahtar: 'yanlis', ozet: 'gib-ozeti' }).girdi.arsivle, true);
  assert.equal(gibOnayliBelgeDogrula(portal, kimlik, [donenTaslak], vkn, gun, { anahtar: aday.anahtar, ozet: 'gib-ozeti' }).girdi.arsivle, false);
  const { girdi } = oku(portal);
  assert.equal(girdi.arsivle, false);
  const [k, k2] = await Promise.all([FD.faturaBelgesiKaydet(girdi), FD.faturaBelgesiKaydet(girdi)]);
  assert.equal(k.id, k2.id);
  assert.ok(k.belge.portalPdfSha256);
  assert.deepEqual((await FD.faturaEki(k.id)).veri, pdf);
  assert.equal(FI.otomatikIletilebilir(k, false), true);
  assert.equal(FI.otomatikFaturaKanaliAcik(k.kanal), false);
  const arsiv = await FA.faturaArsivDosyalari([k]);
  assert.ok(arsiv.dosyalar.some((x) => x.ad.endsWith('.pdf') && x.veri.equals(pdf)));
});

Object.assign(process.env, {
  TRENDYOL_ORTAM: 'canli', TRENDYOL_API_KEY: 'sentetik', TRENDYOL_API_SECRET: 'sentetik', TRENDYOL_SATICI_ID: '12345',
  HEPSIBURADA_ORTAM: 'canli', HEPSIBURADA_MERCHANT_ID: '12345678-1234-4321-8234-123456789abc', HEPSIBURADA_PAROLA: 'sentetik', HEPSIBURADA_KULLANICI: 'sentetik',
  HEPSIBURADA_USER_AGENT: 'AL-LULU-QA', FATURA_BAGLANTI_ANAHTARI: 'a'.repeat(36),
});
const ek = { veri: Buffer.from('%PDF-1.5'), tur: 'application/pdf', ad: 'fatura.pdf' };
const origin = 'https://alluluhome.com';
const kayitOlustur = async (kanal, i) => (await FD.faturaKaydet({ kanal, kayit: 'test-' + i, siparisNo: String(i),
  alici: 'Deneme Müşterisi', no: 'TST2026' + String(i).padStart(9, '0'), tarih: '2026-12-06', matrah: 1000, kdv: 200, toplam: 1200 })).kayit;
const asillFetch = globalThis.fetch;

await test('GIB-ILETIM-01', 'Trendyol 201 kabul, 409 inceleme ve 429 Retry-After kaydı; aynı fatura eşzamanlı iki kez gitmez', async () => {
  let i = 200;
  for (const [http, sonuc] of [[201, 'kabul'], [409, 'inceleme'], [429, 'gecici'], [503, 'inceleme']]) {
    const k = await kayitOlustur('trendyol', ++i);
    let yazma = 0;
    globalThis.fetch = async (g, init) => {
      const u = new URL(g);
      if (u.hostname !== 'apigw.trendyol.com') return asillFetch(g, init);
      if (init.method === 'GET') { assert.match(u.pathname, /v2\/orders$/); return Response.json({ content: [] }); }
      assert.equal(init.body.get('shipmentPackageId'), '2001');
      assert.equal(init.body.get('invoiceNumber'), k.no);
      yazma++;
      return new Response(null, { status: http, headers: { 'Retry-After': '1800' } });
    };
    const aday = { ...a, paketNo: '2001', siparisNo: k.siparisNo };
    try {
      const rs = await Promise.all([FI.faturaIlet(aday, k, ek, origin, false, true), FI.faturaIlet(aday, k, ek, origin, false, true)]);
      assert.equal(yazma, 1);
      const iletim = rs.find((r) => r.sonuc === sonuc);
      assert.ok(iletim, JSON.stringify(rs));
      if (http === 429) assert.ok(Date.parse(iletim.tekrarZamani) > Date.now() + 1_790_000);
      await FI.faturaIlet(aday, k, ek, origin, true, true);
      assert.equal(yazma, 1);
    } finally { globalThis.fetch = asillFetch; }
  }
});

await test('GIB-ILETIM-02', 'HB 401/403 kalıcı, 429 geçici. Paket çoksa yazma yapılmaz, teyit yalnız ilgili kalemlerden gelir', async () => {
  let i = 400;
  for (const [http, sonuc] of [[200, 'kanal'], [401, 'kalici'], [403, 'kalici'], [429, 'gecici'], [0, 'inceleme']]) {
    const k = await kayitOlustur('hepsiburada', ++i);
    let yazma = 0;
    globalThis.fetch = async (g, init) => {
      const u = new URL(g);
      if (u.hostname !== 'oms-external.hepsiburada.com') return asillFetch(g, init);
      if (init.method === 'GET') return Response.json({ items: [
        { id: '1', status: 'Packaged', quantity: 1, packageNumber: 'HB-1', hasInvoice: yazma > 0 },
        { id: '2', status: 'Packaged', quantity: 1, packageNumber: http ? 'HB-1' : 'HB-2', hasInvoice: yazma > 0 },
      ] });
      assert.match(u.pathname, /packagenumber\/HB-1\/invoice$/);
      assert.match(JSON.parse(init.body).invoiceLink, /alluluhome\.com\/fatura\//);
      yazma++;
      return new Response(null, { status: http });
    };
    try {
      const r = await FI.faturaIlet({ ...a, kanal: 'hepsiburada', paketNo: 'HB-1', siparisNo: k.siparisNo }, k, ek, origin, false, true);
      assert.equal(r.sonuc, sonuc, JSON.stringify(r));
      assert.equal(yazma, http ? 1 : 0);
    } finally { globalThis.fetch = asillFetch; }
  }
  assert.equal(faturaImzasiGecerli('12345678-1234-4321-8234-123456789abc', 'ş'.repeat(43)), false);
  assert.deepEqual(disIstekler, []);
});

await test('GIB-GORUNUM-01', 'PDF’siz GİB ZIP’i: HTML görüntüsü belgeye aitse arşivlenir, otomatik iletime girer ve imzalı bağlantıdan sandbox içinde sunulur', async () => {
  const FR = await yukle('/src/pages/fatura/[id].ts');
  const kimlik = { no: 'GIB2026000000021', ettn: 'cccccccc-0000-4000-8000-000000000021' };
  const gun = '2026-12-07';
  const vkn = '1234567890';
  const aday = { ...a, kayit: 'gorunum', anahtar: 'trendyol:gorunum', siparisNo: '0021', paketNo: '2101',
    taslak: { ozet: 'gib-ozeti', kayit: { gib: { durum: 'taslak', ettn: kimlik.ettn, ozet: 'gib-ozeti' } } } };
  const xml = Buffer.from('<Invoice><ID>' + kimlik.no + '</ID><UUID>' + kimlik.ettn + '</UUID><IssueDate>' + gun + '</IssueDate>'
    + '<AccountingSupplierParty><ID schemeID="VKN">' + vkn + '</ID></AccountingSupplierParty>'
    + '<AccountingCustomerParty><ID schemeID="TCKN">11111111111</ID><FirstName>Ayşe</FirstName><FamilyName>Yılmaz</FamilyName></AccountingCustomerParty>'
    + '<Note>Trendyol siparişi: 0021</Note><TaxTotal><TaxAmount>2</TaxAmount></TaxTotal>'
    + '<LegalMonetaryTotal><TaxExclusiveAmount>10</TaxExclusiveAmount><PayableAmount>12</PayableAmount></LegalMonetaryTotal>'
    + '<Signature><SignatureValue>' + 'A'.repeat(64) + '</SignatureValue></Signature></Invoice>');
  const html = Buffer.from('<!doctype html><html><body><h1>e-Arşiv Fatura</h1><p>Fatura No: ' + kimlik.no + '</p><p>ETTN: ' + kimlik.ettn.toUpperCase() + '</p></body></html>');
  const zip = (h, ad = kimlik.ettn + '.html') => ({ ad: 'portal.zip', veri: zipOlustur([{ ad: kimlik.ettn + '.xml', veri: xml }, { ad, veri: h }]) });
  // Başka faturanın görüntüsü (numara/ETTN geçmiyor) alınmaz
  assert.equal(gibOnayliBelgeDogrula(zip(Buffer.from('<html><body>GIB2026000000099</body></html>'), 'baska.html'), kimlik, [aday], vkn, gun).girdi.portalHtml, undefined);
  const { a: hedef, girdi } = gibOnayliBelgeDogrula(zip(html), kimlik, [aday], vkn, gun);
  assert.ok(girdi.portalHtml?.equals(html));
  assert.equal(girdi.portalPdf, undefined);
  assert.equal(girdi.arsivle, false, 'bugünkü, panelden oluşturulmuş ve tutan belge otomatik iletime hazır');
  const k = await FD.faturaBelgesiKaydet(girdi);
  assert.ok(k.belge.portalHtmlSha256);
  assert.equal(k.ek, undefined);
  assert.equal(k.otomatikIletimKapali, undefined);
  assert.equal(FI.gibGorunumuVar(k), true);
  assert.equal(FI.otomatikIletilebilir(k, false, Date.parse(gun + 'T12:00:00Z')), true);
  assert.equal(FI.otomatikIletilebilir({ ...k, kanal: 'hepsiburada' }, true, Date.parse(gun + 'T12:00:00Z')), true);
  assert.deepEqual(await FD.faturaGibHtmlOku(k), html);
  // Kanal anahtarları: panelden kanal kanal; FATURA_OTO_<KANAL>=0 acil durdurma
  const ayar = (o) => ({ otomasyon: { faturaIletKanallari: { trendyol: false, hepsiburada: false, web: false, ...o } } });
  assert.equal(FI.otomatikFaturaKanaliAcik('trendyol', ayar({})), false);
  assert.equal(FI.otomatikFaturaKanaliAcik('trendyol', ayar({ trendyol: true })), true);
  process.env.FATURA_OTO_TRENDYOL = '0';
  assert.equal(FI.otomatikFaturaKanaliAcik('trendyol', ayar({ trendyol: true })), false);
  delete process.env.FATURA_OTO_TRENDYOL;
  // İmzalı herkese açık bağlantı: HTML sandbox içinde, ağ erişimi kapalı; imzasız istek 404
  const link = new URL((await yukle('/src/lib/faturaBaglantisi.ts')).faturaHerkeseAcikAdres(origin, k.id));
  const r = await FR.GET({ params: { id: k.id }, url: link });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/html/);
  assert.match(r.headers.get('content-security-policy'), /^sandbox allow-scripts allow-modals;.*connect-src 'none'/);
  assert.doesNotMatch(r.headers.get('content-security-policy'), /allow-same-origin/);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), html);
  link.searchParams.set('i', 'x'.repeat(43));
  assert.equal((await FR.GET({ params: { id: k.id }, url: link })).status, 404);
  const panel = await FF.GET({ url: new URL('https://alluluhome.com/yonetim/finans/fatura-dosya?id=' + k.id), locals: { rol: 'yonetici' } });
  assert.match(panel.headers.get('content-security-policy'), /^sandbox/);
  const arsiv = await FA.faturaArsivDosyalari([k]);
  assert.ok(arsiv.dosyalar.some((x) => x.ad.includes('GİB Görüntüsü (HTML)') && x.veri.equals(html)));
  assert.equal(arsiv.eksikler.length, 0);

  // Trendyol: dosya değil, GİB görüntüsünün imzalı bağlantısı (seller-invoice-links); pakette görünürse "kanal"
  let linkIstegi; let dosyaIstegi = 0;
  globalThis.fetch = async (g, init) => {
    const u = new URL(g);
    if (u.hostname !== 'apigw.trendyol.com') return asillFetch(g, init);
    if (init.method === 'GET') return Response.json({ content: [{ shipmentPackageId: 2101, invoiceLink: linkIstegi?.invoiceLink }] });
    if (/seller-invoice-file$/.test(u.pathname)) { dosyaIstegi++; return new Response(null, { status: 201 }); }
    assert.match(u.pathname, /\/sellers\/12345\/seller-invoice-links$/);
    linkIstegi = JSON.parse(init.body);
    return new Response(null, { status: 201 });
  };
  try {
    const iletim = await FI.faturaIlet(hedef, k, undefined, origin, false, false);
    assert.equal(iletim.durum, 'gonderildi', JSON.stringify(iletim));
    assert.equal(iletim.sonuc, 'kanal');
    assert.equal(dosyaIstegi, 0);
    assert.equal(linkIstegi.shipmentPackageId, 2101);
    assert.equal(linkIstegi.invoiceNumber, kimlik.no);
    assert.ok(linkIstegi.invoiceLink.startsWith('https://alluluhome.com/fatura/' + k.id + '?i='), linkIstegi.invoiceLink);
  } finally { globalThis.fetch = asillFetch; }
});

await bitir('gib-fatura-asistani');
