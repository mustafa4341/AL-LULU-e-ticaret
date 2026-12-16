/**
 * Paket G Kabul Testleri (15.12.2026) — Müşteriye Açık Web Sitesi, 12 Kanıtsız İndirim Denetimi,
 * Yapısal Veri (JSON-LD), GEO (/llms.txt), SEO (/sitemap.xml) ve Google Merchant Center (/urun-akisi.xml).
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, yukle, assert, KOK } from '../qa04/_ortam.mjs';

const K = await yukle('/src/lib/katalog.ts');
const ID = await yukle('/src/lib/indirimDenetimi.ts');
const oku = (p) => fs.readFileSync(path.join(KOK, p), 'utf8');

await test('PG-01A', 'Vitrin fiyat sunumu: kanıtsız elle girilen üstü çizili fiyat mağazada ve JSON-LD StrikethroughPrice alanında gösterilmez', () => {
  const ornekUrun = {
    id: 'test-1', durum: 'yayinda', marka: 'Fissler', ad: 'Vitaquick 6 L', kisaAd: 'Vitaquick 6 L',
    sku: 'SKU-1', fiyat: 12999, stok: 5, maxAdet: 5, oncelik: 10, oneCikan: false,
    kategoriler: ['duduklu-tencere'], gorseller: [], ozet: '', aciklama: '', teknik: [],
    kutuIcerigi: [], oneCikanBilgiler: [], pisirme: [], sss: [], birlikteIyiGider: [],
    kampanya: { oncekiFiyat: 14500, baslangic: '2026-12-10T00:00:00Z', etiket: 'İndirim' },
    fiyatGecmisi: [],
  };
  const kat = new K.Katalog({
    surum: 1,
    site: { ad: 'AL LULU HOME', url: 'https://alluluhome.com', slogan: '', eposta: '', kurumsalEposta: '', whatsapp: '', calismaSaatleri: '', adres: '', iadeGun: 14, indirimReferansGun: 10, fiyatSunumu: 'dengeli', bakim: false, duyuru: '', kargo: { firma: 'Aras', ucret: 99, ucretsizEsik: 1999, kesimSaati: 15, teslimGun: [1, 3] } },
    anaSayfa: {},
    kategoriler: [{ id: 'duduklu-tencere', ad: 'Düdüklü Tencereler', aciklama: '', sira: 1 }],
    urunler: [ornekUrun],
    setler: [],
    sss: [],
    paytrStokIslemleri: {},
  });
  const bilgi = kat.fiyatBilgisi(ornekUrun, Date.parse('2026-12-15T10:00:00Z'));
  assert.equal(bilgi.onceki, undefined, 'Kanıtsız elle eski fiyat vitrinde gösterilmemeli');
  assert.equal(bilgi.yuzde, undefined, 'Kanıtsız yüzde rozeti gösterilmemeli');
  assert.equal(bilgi.etiket, undefined, 'Kanıtsız kampanya etiketi gösterilmemeli');
  assert.equal(ID.indirimDenetimi(ornekUrun)?.durum, 'incele');
});

await test('PG-01B', 'Google Merchant Center (/urun-akisi.xml) kanıtsız sale_price basmaz, müşterinin gerçek ödeyeceği fiyatı kullanır', async () => {
  const gmc = oku('src/pages/urun-akisi.xml.ts');
  const kod = gmc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!kod.includes('<g:sale_price>'), 'GMC feed kodu <g:sale_price> etiketi üretmemeli');
  assert.ok(gmc.includes('const b = k.fiyatBilgisi(u, simdi)'), 'GMC feed mağazanın gerçek Katalog.fiyatBilgisi hesabını kullanmalı');
  assert.ok(gmc.includes('const odenecek = b.sepette?.fiyat ?? b.fiyat'), 'GMC <g:price> sepetteki gerçek ödenen fiyatla aynı olmalı');

  const GmcMod = await yukle('/src/pages/urun-akisi.xml.ts');
  const ornekUrun = {
    id: 'gmc-test-1', durum: 'yayinda', marka: 'Fissler', ad: 'Vitaquick 6 L', kisaAd: 'Vitaquick 6 L',
    sku: 'SKU-1', fiyat: 12999, stok: 5, maxAdet: 5, oncelik: 10, oneCikan: false,
    kategoriler: ['duduklu-tencere'], gorseller: [{ src: '/img/ornek.webp', alt: 'Vitaquick' }],
    ozet: 'Test özet', aciklama: '', teknik: [], kutuIcerigi: [], oneCikanBilgiler: [],
    pisirme: [], sss: [], birlikteIyiGider: [],
    kampanya: { oncekiFiyat: 14999, baslangic: '2026-12-10T00:00:00Z', etiket: 'İndirim' },
    fiyatGecmisi: [],
  };
  const kat = new K.Katalog({
    surum: 1,
    site: { ad: 'AL LULU HOME', url: 'https://alluluhome.com', slogan: 'Test', eposta: '', kurumsalEposta: '', whatsapp: '', calismaSaatleri: '', adres: '', iadeGun: 14, indirimReferansGun: 10, fiyatSunumu: 'dengeli', bakim: false, duyuru: '', kargo: { firma: 'Aras', ucret: 99, ucretsizEsik: 1999, kesimSaati: 15, teslimGun: [1, 3] } },
    anaSayfa: {},
    kategoriler: [{ id: 'duduklu-tencere', ad: 'Düdüklü Tencereler', aciklama: '', sira: 1 }],
    urunler: [ornekUrun],
    setler: [],
    sss: [],
    paytrStokIslemleri: {},
  });
  const res = GmcMod.urunAkisi({ locals: { katalog: kat }, site: new URL('https://alluluhome.com') }, 'google');
  const xml = await res.text();
  assert.ok(!xml.includes('<g:sale_price>'), 'Üretilen XML içinde <g:sale_price> bulunmamalı');
  assert.ok(xml.includes('<g:price>12999.00 TRY</g:price>'), 'XML gerçek satış fiyatını (12999.00 TRY) yazmalı');
  assert.ok(!xml.includes('14999.00 TRY'), 'Kanıtsız elle girilen eski fiyat (14999) GMC akışına sızmamalı');
});

await test('PG-01C', 'Ürün sayfası (PDP), GEO (/llms.txt) ve SEO (/sitemap.xml) tek katalog kaynağından beslenir', () => {
  const pdp = oku('src/components/UrunSayfasi.astro');
  assert.ok(pdp.includes("'@type': 'Product'") && pdp.includes("'@type': 'Offer'") && pdp.includes('OfferShippingDetails') && pdp.includes('hasMerchantReturnPolicy'), 'PDP zengin Product/Offer/Shipping/Return JSON-LD içermeli');
  assert.ok(pdp.includes('bilgi.onceki && !bilgi.sepette') && pdp.includes('StrikethroughPrice'), 'JSON-LD StrikethroughPrice yalnız doğrulanmış bilgi.onceki varken yazılmalı');
  const llms = oku('src/pages/llms.txt.ts');
  assert.ok(llms.includes('k.fiyatBilgisi(u)') && llms.includes('urunGtin') && llms.includes('urunMpn'), '/llms.txt gerçek fiyat, GTIN ve MPN ile beslenmeli');
  const sitemap = oku('src/pages/sitemap.xml.ts');
  assert.ok(sitemap.includes('/urun/') && sitemap.includes('/kategori/'), '/sitemap.xml ürün ve kategori URL bütünlüğünü korumalı');
});

await bitir('paket-g-kabul');
