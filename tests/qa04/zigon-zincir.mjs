/**
 * QA-04 Senaryo A — Trendyol zigon siparişi baştan sona TEK zincirde (gerçek PostgreSQL + sahte Trendyol + sanal GİB portalı).
 *
 *   sipariş aktarımı → stok düşümü → kargoya veriliş → fatura taslağı (KDV %10, iskontosuz) → onay → GİB'e aktarım (eklenti çekirdeği,
 *   sahte portal, geri okuma) → GİB XML'i yükleme (eşleştirme + doğrulama) → PDF ekleme → Trendyol'a iletim (sahte API)
 *   → Trendyol ekstresi + Trendyol kargo faturası → kâr yeniden hesap (tahmini kargo yerine gerçek) → çetelede çift gider yok.
 *
 * Referans rakamlar (03.12 maliyet denetimi): 2.700 TL zigon, %4,4 komisyon, KDV %10, alış 681,82 TL (KDV hariç), 24 desi DHL,
 * paketleme 80 TL → kâr 1.158,08 TL (tahmini kargo 525,59); gerçek kargo faturası 480 TL gelince kâr 1.196,07 TL.
 * Canlıya bağlanmaz: Supabase yerine yerel PostgreSQL + PostgREST taklidi; Trendyol ve GİB sahte; diğer her dış istek engellenir.
 * Çalıştırma: QA_PG_PORT=<port> node tests/qa04/zigon-zincir.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { test, bitir, yukle, assert, KOK, VERI, disIstekler } from './_ortam.mjs';

const { psql, baslat, TEST_ANAHTARI } = await import('../yardimci/postgrest-taklit.mjs');
const yedekArac = await import('../../scripts/tam-yedek.mjs');
try { await psql('postgres', 'select 1;'); } catch (e) { console.log('ATLANDI: yerel PostgreSQL yok (' + e.message.slice(0, 80) + ')'); process.exit(0); }

const DB = 'qa04_zigon_zincir';
await psql('postgres', `drop database if exists ${DB} with (force);`);
await psql('postgres', `create database ${DB};`);
await psql(DB, `do $$ begin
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
for (const g of yedekArac.migrationlar(KOK)) {
  if (g.surum === '20261121160000') continue;
  await psql(DB, 'begin;\n' + fs.readFileSync(path.join(KOK, 'supabase', 'migrations', g.ad), 'utf8') + '\ncommit;');
}
const sunucu = await baslat(DB, 0);

// Uygulama ortamı: yerel veritabanı + sahte Trendyol kimliği (canlı anahtar DEĞİL; istekler aşağıdaki sahte API'ye gider)
fs.copyFileSync(path.join(KOK, 'veri', 'magaza.json'), path.join(VERI, 'magaza.json'));
Object.assign(process.env, {
  SUPABASE_URL: sunucu.url, SUPABASE_KEY: 'anon', SUPABASE_SUNUCU_ANAHTARI: TEST_ANAHTARI, ILK_KURULUM: '1',
  TRENDYOL_SATICI_ID: '999001', TRENDYOL_API_KEY: 'qa-sahte-anahtar', TRENDYOL_API_SECRET: 'qa-sahte-gizli', TRENDYOL_ORTAM: 'canli',
});
/** Sahte Trendyol API: yalnız apigw.trendyol.com; çağrılar kaydedilir. Başka her dış adres _ortam kalkanında engellenir. */
const tyIstekleri = [];
const kalkan = globalThis.fetch;
globalThis.fetch = async (girdi, init) => {
  const url = new URL(typeof girdi === 'string' ? girdi : girdi instanceof URL ? girdi.href : girdi.url);
  if (url.hostname === 'apigw.trendyol.com') {
    const govde = init?.body;
    tyIstekleri.push({ yol: url.pathname, yontem: init?.method ?? 'GET', form: govde instanceof FormData ? Object.fromEntries([...govde.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : `dosya:${v.name}:${v.type}:${v.size}`])) : undefined });
    if (url.pathname.endsWith('/seller-invoice-file')) return new Response('', { status: 201 });
    return new Response(JSON.stringify({ content: [], totalPages: 0, items: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return kalkan(girdi, init);
};

const depo = await yukle('/src/lib/depo.ts');
const pd = await yukle('/src/lib/pazaryeriDepo.ts');
const fd = await yukle('/src/lib/finansDepo.ts');
const fm = await yukle('/src/lib/faturaMerkezi.ts');
const ft = await yukle('/src/lib/faturaTaslak.ts');
const fb = await yukle('/src/lib/faturaBelge.ts');
const fi = await yukle('/src/lib/faturaIlet.ts');
const gp = await yukle('/src/lib/gibPortal.ts');
const ts = await yukle('/src/lib/tasiyici.ts');
const sd = await yukle('/src/lib/satisDefteri.ts');
const om = await yukle('/src/lib/onMuhasebe.ts');
const pa = await yukle('/src/lib/pazaryeriApi.ts');
// GİB eklentisi çekirdeği tarayıcıdaki gibi düz betik olarak ayrı bağlamda
const baglamG = vm.createContext({ crypto: globalThis.crypto, URLSearchParams, Intl, Date, JSON, Math, Set, Error, TypeError, Object, Array, String, Number, Promise });
vm.runInContext(fs.readFileSync(path.join(KOK, 'araclar/gib-eklentisi/gib-cekirdek.js'), 'utf8'), baglamG);
const G = baglamG.AlluluGib;

const ZIGON = 'qa-zigon-ceviz'; const BARKOD = 'QA8690000000017'; const SNO = '11999000001'; const PAKET = '4499000001';
const stok = async () => Number(await psql(DB, `select stok from public.urunler where id = '${ZIGON}';`));
const adayBul = async () => {
  const [f, py, ayar] = await Promise.all([fd.finansOku(), pd.pazaryeriSiparisleriOku(), pd.envanterAyarlariOku()]);
  return { f, py, a: fm.faturaAdaylari(f, [], py, ayar, Date.now()).find((x) => x.siparisNo === SNO) };
};
/** Sipariş anı: maliyet kaydından SONRA (kâr satış anındaki maliyetle hesaplanır); ZINCIR-01'de sabitlenir */
let siparisAni;
const tyPaket = (hamDurum, ek = {}) => ({
  kanal: 'trendyol', anahtar: PAKET, siparisNo: SNO, paketNo: PAKET, tarih: siparisAni, hamDurum,
  musteri: 'Ayşe Yılmaz', il: 'İstanbul', ilce: 'Kadıköy', kargoFirma: 'DHL eCommerce Marketplace', toplam: 270000,
  fatura: { ad: 'Ayşe Yılmaz', adres: 'Moda Cad. No 5', il: 'İstanbul', ilce: 'Kadıköy' },
  kalemler: [{ satirId: 'zl1', barkod: BARKOD, ad: '3’lü Zigon Sehpa Takımı Ceviz', adet: 1, tutar: 270000, komisyonBp: 440, kdvOrani: 10, desi: 24, hamDurum }],
  ...ek,
});

try {
  await test('QA04-ZINCIR-00', 'Kurulum: katalog (ilk kurulum), zigon ürünü stok 3, Trendyol eşleşmesi, maliyet/desi/paketleme, DHL doğrulanmış', async () => {
    const m0 = await depo.magazaOku(true);
    assert.ok(m0.urunler.length > 0, 'katalog kuruldu');
    delete process.env.ILK_KURULUM;
    await depo.magazaGuncelle((m) => {
      const u = structuredClone(m.urunler.find((x) => x.durum === 'yayinda'));
      Object.assign(u, { id: ZIGON, ad: '3’lü Zigon Sehpa Takımı Ceviz', kisaAd: 'Zigon Ceviz', marka: 'Genel Markalar', sku: 'ALH-ZIG-5234-CVZ', fiyat: 2700, stok: 3, sepetteIndirim: 0, kampanya: undefined, firsat: undefined });
      m.urunler.push(u);
    }, 'QA zincir testi ürünü');
    assert.equal(await stok(), 3);
    await pd.envanterAyarlariGuncelle((a) => {
      a.kanallar.trendyol.stokBaslangic = '2026-01-01T00:00:00.000Z';
      a.kanallar.trendyol.urunler[ZIGON] = { satista: true, kod: BARKOD };
    });
    await fd.hbUrunleriGuncelle((h) => { h[ZIGON] = { kategori: 'elle', desi: 24, kdv: 10, maliyet: 68182, paketleme: 8000 }; });
    const dhl = ts.VARSAYILAN_TASIYICILAR.find((x) => x.kod === 'dhl-ecommerce');
    await fd.tasiyiciKaydet({ kod: dhl.kod, ad: dhl.ad, adlar: dhl.adlar, unvan: dhl.unvan, vkn: dhl.vkn, vergiDairesi: dhl.vergiDairesi, kaynak: dhl.kaynak }, { belge: 'QA sentetik DHL kargo faturası', kaydeden: 'yonetici' });
    assert.equal(pa.pazaryeriApiDurumu('trendyol'), 'canli', 'sahte Trendyol kimliğiyle API bağlı sayılır');
  });

  await test('QA04-ZINCIR-01', 'Sipariş gelir: stok 3 → 2, stok defterinde Trendyol hareketi; aynı aktarım tekrar gelirse ikinci düşüm yok', async () => {
    siparisAni = new Date().toISOString();
    const o = await pd.pazaryeriAktar('trendyol', [tyPaket('Created')], 'excel');
    assert.equal(o.yeni, 1);
    assert.equal(await stok(), 2);
    const h = JSON.parse(await psql(DB, `select row_to_json(t) from public.stok_hareketleri t where urun_id = '${ZIGON}' order by id desc limit 1;`));
    assert.equal(h.degisim, -1);
    assert.match(h.sebep, new RegExp(SNO));
    const tekrar = await pd.pazaryeriAktar('trendyol', [tyPaket('Created')], 'excel');
    assert.equal(tekrar.yeni, 0);
    assert.equal(await stok(), 2, 'tekrar aktarım stoğu düşürmez');
  });

  await test('QA04-ZINCIR-02', 'Kargoya verilir: durum kargoda, stok değişmez, gönderim tarihi faturaya hazır', async () => {
    await pd.pazaryeriAktar('trendyol', [tyPaket('Shipped', { kargoTakip: '7260001234', guncelleme: new Date().toISOString() })], 'excel');
    const s = (await pd.pazaryeriSiparisleriOku()).find((x) => x.siparisNo === SNO);
    assert.equal(s.durum, 'kargoda');
    assert.equal(await stok(), 2);
  });

  let anahtar; let onayOzet;
  await test('QA04-ZINCIR-03', 'Fatura taslağı: 2.700,00 TL, KDV %10 (matrah 2.454,55 + KDV 245,45), DHL taşıyıcı, internet satışı notu; engel yok', async () => {
    const { a } = await adayBul();
    assert.ok(a, 'taslak listede');
    anahtar = a.anahtar;
    assert.equal(a.toplam.genel, 270000);
    assert.equal(a.toplam.matrah, 245455);
    assert.equal(a.toplam.kdv, 24545);
    assert.deepEqual(a.satirlar.map((s) => s.kdvOrani), [10]);
    const engeller = a.taslak.kontroller.filter((k) => k.seviye === 'engel');
    assert.deepEqual(engeller.map((k) => k.kod + ': ' + k.mesaj), []);
    assert.equal(a.taslak.durum, 'inceleme');
    // 04.12 isteği: faturanın Not alanı kısa ("Trendyol siparişi: <no>"); uzun 509 metni faturaNotuUzun'da durur
    assert.equal(gp.faturaNotu(ft.taslakIcerigi(a)), 'Trendyol siparişi: ' + a.siparisNo);
    assert.match(gp.faturaNotuUzun(ft.taslakIcerigi(a)), /internet üzerinden/);
  });

  await test('QA04-ZINCIR-04', 'Onay: ekranda görülen içerik onaylanır; aynı onay tekrar gelirse tek kayıt', async () => {
    const { a } = await adayBul();
    const girdi = { ozet: a.taslak.ozet, icerik: ft.taslakIcerigi(a), beklenenDuzeltme: JSON.stringify(a.taslak.kayit?.duzeltme ?? {}), kaydeden: 'yonetici' };
    await fd.faturaTaslagiOnayla(a.anahtar, girdi);
    await fd.faturaTaslagiOnayla(a.anahtar, girdi);
    const { a: b, f } = await adayBul();
    assert.equal(b.taslak.durum, 'onayli');
    assert.equal(f.faturaTaslaklari.find((x) => x.anahtar === anahtar).onayGecmisi.length, 1);
    onayOzet = b.taslak.kayit.onay.ozet;
  });

  let gib;
  await test('QA04-ZINCIR-05', 'GİB aktarımı (sanal portal): sunucu kilidi açılır, taslak oluşur, portaldan geri okunup doğrulanır, sonuç kaydedilir', async () => {
    const kilit = await fd.faturaTaslagiGibBaslat(anahtar, onayOzet, false, 'yonetici');
    assert.equal(kilit.tamam, true, JSON.stringify(kilit));
    const { a } = await adayBul();
    const paket = gp.gibPaketi(anahtar, onayOzet, a.taslak.kayit.onay.icerik);
    // Sanal portal: oluşturulan taslağı gönderilen veriyle geri verir
    const belgeler = []; const ayrintilar = new Map(); const istekler = [];
    const portalFetch = async (url, init) => {
      const p = new URLSearchParams(init.body); const jp = JSON.parse(p.get('jp')); istekler.push(p.get('cmd'));
      const yanit = (data) => ({ text: async () => JSON.stringify({ data }) });
      if (p.get('cmd') === 'EARSIV_PORTAL_TASLAKLARI_GETIR') return yanit(belgeler);
      if (p.get('cmd') === 'EARSIV_PORTAL_FATURA_GETIR') return yanit(ayrintilar.get(jp.ettn) ?? {});
      if (p.get('cmd') === 'EARSIV_PORTAL_FATURA_OLUSTUR') {
        const ettn = '7d3c9a10-0000-4000-8000-000000000001';
        belgeler.push({ ettn, belgeNumarasi: 'GIB2026000000777', aliciVknTckn: jp.vknTckn, onayDurumu: 'Onaylanmadı' });
        ayrintilar.set(ettn, { vknTckn: jp.vknTckn, siparisNumarasi: jp.siparisNumarasi, not: jp.not, malHizmetTable: jp.malHizmetTable, aliciAdi: jp.aliciAdi, aliciSoyadi: jp.aliciSoyadi, aliciUnvan: jp.aliciUnvan, odenecekTutar: Number(jp.odenecekTutar).toFixed(2), hesaplanankdv: jp.hesaplanankdv, matrah: jp.matrah });
        return yanit('Faturanız başarıyla oluşturulmuştur.');
      }
      return yanit(null);
    };
    gib = await G.aktar(paket, { fetch: portalFetch, kok: 'https://earsivportal.efatura.gov.tr', token: 'tkn', simdi: new Date() });
    assert.equal(gib.durum, 'taslak', JSON.stringify(gib));
    assert.deepEqual([...gib.dogrulama.farklar], []);
    assert.equal(istekler.filter((x) => x === 'EARSIV_PORTAL_FATURA_OLUSTUR').length, 1, 'tek oluşturma');
    const olusan = [...ayrintilar.values()][0];
    assert.equal(Number(olusan.odenecekTutar), 2700);
    assert.equal(olusan.malHizmetTable.length, 1);
    assert.equal(Number(olusan.malHizmetTable[0].kdvOrani), 10);
    await fd.faturaTaslagiGibSonucu(anahtar, { durum: 'taslak', ettn: gib.ettn, belgeNo: gib.belgeNo, ozet: onayOzet, mesaj: gib.mesaj, kaydeden: 'yonetici' });
    const { a: b } = await adayBul();
    assert.equal(b.taslak.durum, 'gib');
  });

  let fatura;
  await test('QA04-ZINCIR-06', 'İmzalanan belgenin XML’i yüklenir: siparişle eşleşir, tutar/KDV/alıcı doğrulanır, fatura kaydı GİB numarasıyla açılır', async () => {
    const { a, f } = await adayBul();
    const bugun = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
    const IMZA = '<ds:Signature><ds:SignedInfo/><ds:SignatureValue>' + 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo'.repeat(3) + '</ds:SignatureValue></ds:Signature>';
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="x" xmlns:cbc="y" xmlns:ext="z" xmlns:ds="w">
  <ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent>${IMZA}</ext:ExtensionContent></ext:UBLExtension></ext:UBLExtensions>
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID><cbc:CustomizationID>TR1.2</cbc:CustomizationID><cbc:ProfileID>EARSIVFATURA</cbc:ProfileID>
  <cbc:ID>${gib.belgeNo}</cbc:ID><cbc:UUID>${gib.ettn}</cbc:UUID><cbc:IssueDate>${bugun}</cbc:IssueDate><cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode>
  <cbc:Note>Bu satış internet üzerinden yapılmıştır. Trendyol sipariş no: ${SNO} · paket no: ${PAKET}.</cbc:Note>
  <cac:OrderReference><cbc:ID>${SNO}</cbc:ID><cbc:IssueDate>${bugun}</cbc:IssueDate></cac:OrderReference>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">1234567890</cbc:ID></cac:PartyIdentification></cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="TCKN">${a.alici.tckn || '11111111111'}</cbc:ID></cac:PartyIdentification><cac:Person><cbc:FirstName>Ayşe</cbc:FirstName><cbc:FamilyName>Yılmaz</cbc:FamilyName></cac:Person></cac:Party></cac:AccountingCustomerParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="TRY">245.45</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="TRY">2454.55</cbc:TaxExclusiveAmount><cbc:PayableAmount currencyID="TRY">2700.00</cbc:PayableAmount></cac:LegalMonetaryTotal>
  <cac:InvoiceLine><cbc:ID>1</cbc:ID><cac:TaxTotal><cbc:TaxAmount currencyID="TRY">245.45</cbc:TaxAmount></cac:TaxTotal></cac:InvoiceLine>
</Invoice>`;
    const b = fb.satisBelgesiOku(xml);
    const adaylar = fm.faturaAdaylari(f, [], await pd.pazaryeriSiparisleriOku(), await pd.envanterAyarlariOku(), Date.now());
    const bul = fb.belgeEslestir(b, adaylar);
    assert.equal(bul.aday?.anahtar, anahtar, bul.neden);
    const { engeller } = fb.belgeDogrula(b, a, {});
    assert.deepEqual(engeller, []);
    fatura = await fd.faturaBelgesiKaydet({ kanal: a.kanal, kayit: a.kayit, siparisNo: a.siparisNo, alici: a.alici.ad, matrah: a.toplam.matrah, kdv: a.toplam.kdv, toplam: a.toplam.genel, no: b.no, ettn: b.ettn, tarih: b.tarih, profil: b.profil, xml, kaydeden: 'yonetici' });
    assert.equal(fatura.no, 'GIB2026000000777');
    assert.equal(fatura.toplam, 270000);
    const { a: c } = await adayBul();
    assert.equal(c.taslak.durum, 'iletilecek');
  });

  await test('QA04-ZINCIR-07', 'PDF eklenir ve Trendyol’a iletilir (sahte API): doğru paket, tek yükleme, iletim “gönderildi”; taslak “tamam”', async () => {
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
    await fd.faturaDosyaKaydet(fatura.id, new File([pdf], 'fatura.pdf', { type: 'application/pdf' }));
    const { a, f } = await adayBul();
    const k = f.faturalar.find((x) => x.id === fatura.id);
    const ek = await fd.faturaEki(k.id);
    assert.ok(ek, 'fatura dosyası okunur');
    const once = tyIstekleri.length;
    const iletim = await fi.faturaIlet(a, k, { veri: ek.veri, tur: ek.kayit.ek.tur, ad: ek.kayit.ek.ad }, 'https://alluluhome.com', false);
    assert.equal(iletim.durum, 'gonderildi', JSON.stringify(iletim));
    const yuklemeler = tyIstekleri.slice(once).filter((x) => x.yol.endsWith('/seller-invoice-file'));
    assert.equal(yuklemeler.length, 1);
    assert.match(yuklemeler[0].yol, /\/sellers\/999001\/seller-invoice-file$/);
    assert.equal(yuklemeler[0].form.shipmentPackageId, PAKET);
    assert.match(yuklemeler[0].form.file, /^dosya:.*:application\/pdf:/);
    const { a: b } = await adayBul();
    assert.equal(b.taslak.durum, 'tamam');
  });

  await test('QA04-ZINCIR-08', 'Kâr: önce tahmini kargoyla 1.158,08 TL; Trendyol ekstresi + kargo faturası (480 TL) gelince gerçek kargoyla yeniden hesaplanır; çift gider yok', async () => {
    const magaza = await depo.magazaOku(true);
    const defter = async () => sd.satisDefteri({ webSiparisleri: [], pazaryeriSiparisleri: await pd.pazaryeriSiparisleriOku(), magaza, finans: await fd.finansOku(), kanalDurumuBul: () => 'canli' }).filter((r) => r.siparisNo === SNO);
    const d1 = await defter();
    assert.equal(d1.length, 1, 'satış defterinde tek satır (hayalet/çift kayıt yok)');
    assert.equal(d1[0].kdvHaricGelir, 245455);
    assert.equal(d1[0].komisyon, 11880);
    assert.equal(d1[0].kargo, 52559, 'tarife tahmini: DHL 24 desi');
    assert.equal(d1[0].netKar, 115808);
    // Trendyol hakediş ekstresi ve kargo faturası detayı
    await fd.trendyolKaydet([{ id: 'TY-' + SNO, tarih: new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }), brut: 270000, indirim: 0, iade: 0, komisyon: 11880, hizmet: 1319, kargo: 0, diger: 0, stopaj: 2455 }]);
    await fd.tyKargoFaturasiKaydet('QASERI1', { cekim: new Date().toISOString(), faturaToplami: 48000, kdvDahil: true, kalemler: [{ siparisNo: SNO, parcelId: '7260001234', tur: 'gonderi', tutar: 48000, desi: 22 }] });
    const d2 = await defter();
    assert.equal(d2.length, 1);
    assert.equal(d2[0].kargo, 48000, 'gerçek kargo faturası tahminin yerine geçer');
    assert.equal(d2[0].netKar, 245455 - 9900 - 40000 - 1099 - 6667 - 68182);
    const f = await fd.finansOku();
    const ay = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }).slice(0, 7);
    const h = om.ceteleHareketleri(f, d2, ay + '-01', ay + '-31');
    assert.equal(h.filter((x) => x.tur === 'pazaryeri-kesinti').length, 0, 'kargo faturası siparişe dağıtıldı; çetelede ikinci kez gider olmaz');
    return `kâr ${d1[0].netKar / 100} → ${d2[0].netKar / 100} TL`;
  });

  await test('QA04-ZINCIR-09', 'Zincir sonu: stok 2, tek fatura, tek GİB belgesi, dış ağa (Trendyol/GİB dışında) hiç istek yok', async () => {
    assert.equal(await stok(), 2);
    const f = await fd.finansOku();
    assert.equal(f.faturalar.filter((x) => !x.iptal && x.siparisNo === SNO).length, 1);
    assert.deepEqual(disIstekler, []);
  });

  // QA-05 (06.12.2026 canlı hata): Trendyol iadeyi KABUL etti ama paket "Delivered" kaldı; panel satışı saymaya devam ediyordu.
  await test('QA05-IADE-01', 'Kabul edilen kanal iadesi: kalem iade olur, stok değişmez (kontrol bekler); aynı talep ikinci kez işlenmez', async () => {
    await pd.pazaryeriAktar('trendyol', [tyPaket('Delivered', { kargoTakip: '7260001234', guncelleme: new Date().toISOString() })], 'excel');
    const id = (await pd.pazaryeriSiparisleriOku()).find((x) => x.siparisNo === SNO).id;
    assert.equal(await pd.pazaryeriKanalIadesiIsle(id, { iadeId: 'claim-qa-1-' + BARKOD, barkod: BARKOD, adet: 1, urun: 'Zigon' }), 'islendi');
    assert.equal(await pd.pazaryeriKanalIadesiIsle(id, { iadeId: 'claim-qa-1-' + BARKOD, barkod: BARKOD, adet: 1, urun: 'Zigon' }), 'zaten');
    const s = (await pd.pazaryeriSiparisleriOku()).find((x) => x.siparisNo === SNO);
    assert.equal(s.durum, 'iade');
    assert.equal(s.kalemler[0].durum, 'iade');
    assert.equal(s.kalemler[0].stok, 'dusuldu', 'stok ürün gelip kontrol edilene kadar değişmez');
    assert.equal(await stok(), 2);
  });

  await test('QA05-IADE-02', 'Sonraki eşitleme paket "Delivered" dese de iade geri alınmaz, çelişki uyarısı yazılmaz; satış defterinde satış + ters kayıt (net 0)', async () => {
    await pd.pazaryeriAktar('trendyol', [tyPaket('Delivered', { kargoTakip: '7260001234', guncelleme: new Date(Date.now() + 60_000).toISOString() })], 'api');
    const s = (await pd.pazaryeriSiparisleriOku()).find((x) => x.siparisNo === SNO);
    assert.equal(s.durum, 'iade', 'kanalın kabul ettiği iade korunur');
    assert.equal(s.durumCakismasi, undefined);
    const d = sd.satisDefteri({ webSiparisleri: [], pazaryeriSiparisleri: [s], magaza: (await depo.magazaOku(true)), finans: await fd.finansOku(), kanalDurumuBul: () => 'canli' })
      .filter((r) => r.siparisNo === SNO);
    assert.equal(d.reduce((t, r) => t + r.musteriOdedigi, 0), 0, 'satış ve iade ters kaydı birbirini götürür');
    assert.ok(d.some((r) => r.tur === 'iade'), 'iade satırı var');
    const a = (await adayBul()).a;
    assert.equal(a?.iade?.belgeGerekli, true, 'kesilmiş faturaya iade belgesi gerekir');
  });
} finally {
  await sunucu.kapat();
  await psql('postgres', `drop database if exists ${DB} with (force);`).catch(() => undefined);
}
await bitir('qa04-zigon-zincir');
