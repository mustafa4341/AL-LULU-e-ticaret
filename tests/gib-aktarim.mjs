/**
 * AL LULU HOME — GİB taslak aktarım eklentisinin çekirdeği (araclar/gib-eklentisi/gib-cekirdek.js), SAHTE bir portal yanıtlayıcıyla.
 * Gerçek GİB'e bağlanmaz, fatura/taslak oluşturmaz.
 * Çalıştırma: node tests/gib-aktarim.mjs
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const kok = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Eklenti dosyası tarayıcıdaki gibi (modül değil, düz betik) ayrı bir bağlamda çalıştırılır
const baglamG = vm.createContext({ crypto: globalThis.crypto, URLSearchParams, Intl, Date, JSON, Math, Set, Error, TypeError, Object, Array, String, Number, Promise, AbortSignal, TextDecoder, Uint8Array });
vm.runInContext(fs.readFileSync(path.join(kok, 'araclar/gib-eklentisi/gib-cekirdek.js'), 'utf8'), baglamG);
const G = baglamG.AlluluGib;

let gecen = 0; let kalan = 0;
async function test(ad, fn) {
  try { await fn(); gecen++; console.log(`  PASS  ${ad}`); }
  catch (e) { kalan++; console.error(`  FAIL  ${ad}\n        → ${e.stack}`); }
}

/** Sahte portal: taslak listesi bellekte; istekleri kaydeder */
function portal(o = {}) {
  const belgeler = [...(o.belgeler ?? [])];
  const ayrintilar = new Map(Object.entries(o.ayrintilar ?? {}));
  const istekler = [];
  const fetch = async (url, init) => {
    const p = new URLSearchParams(init.body);
    const jp = JSON.parse(p.get('jp'));
    istekler.push({ url, cmd: p.get('cmd'), pageName: p.get('pageName'), token: p.get('token'), callid: p.get('callid'), jp });
    const yanit = (data) => ({ text: async () => JSON.stringify({ data }) });
    if (o.oturumDustu) return { text: async () => '<html>Giriş</html>' };
    switch (p.get('cmd')) {
      case 'EARSIV_PORTAL_TASLAKLARI_GETIR': return yanit(belgeler);
      case 'EARSIV_PORTAL_FATURA_GETIR': return yanit(ayrintilar.get(jp.ettn) ?? {});
      case 'EARSIV_PORTAL_FATURA_GOSTER': return yanit(o.gosterHtml ? o.gosterHtml(jp) : null);
      case 'EARSIV_PORTAL_FATURA_OLUSTUR': {
        if (o.olusturHata) return { text: async () => JSON.stringify({ error: '1', messages: [{ type: '4', text: o.olusturHata }] }) };
        if (o.agKoptu) throw new TypeError('Failed to fetch');
        const adet = o.yeniTaslakSayisi ?? 1;
        for (let i = 0; i < adet; i++) {
          const sira = String(belgeler.length);
          const ettn = `aaaaaaaa-0000-4000-8000-${sira.padStart(12, '0')}`;
          belgeler.push({ ettn, belgeNumarasi: `GIB2026${sira.padStart(9, '0')}`, aliciVknTckn: o.farkliAlici ? '99999999999' : jp.vknTckn, onayDurumu: 'Onaylanmadı' });
          // Portal oluşturduğu taslağı, gönderilen veriyle (gerçekçi: string tutarlar) geri verir; ayrintiBoz ile portal değişikliği taklit edilir
          let d = { vknTckn: jp.vknTckn, siparisNumarasi: jp.siparisNumarasi, not: jp.not, malHizmetTable: jp.malHizmetTable,
            aliciAdi: jp.aliciAdi, aliciSoyadi: jp.aliciSoyadi, aliciUnvan: jp.aliciUnvan,
            odenecekTutar: jp.odenecekTutar === undefined ? undefined : Number(jp.odenecekTutar).toFixed(2),
            hesaplanankdv: jp.hesaplanankdv, matrah: jp.matrah };
          if (o.ayrintiBoz) d = o.ayrintiBoz(d);
          if (!o.ayrintiYok) ayrintilar.set(ettn, d);
        }
        return yanit('Faturanız başarıyla oluşturulmuştur. Düzenlenen Belgeler menüsünden faturanıza ulaşabilirsiniz.');
      }
      default: return yanit(null);
    }
  };
  return { fetch, istekler, belgeler };
}

const paket = (o = {}) => ({
  surum: 1, kaynak: 'alluluhome', anahtar: 'trendyol:trendyol-900', ozet: 'x'.repeat(64), kanal: 'trendyol', siparisNo: '11861062951',
  vknTckn: '11111111111', toplam: 1429900, olusturma: '2026-12-03T10:00:00Z',
  fatura: { faturaUuid: '', belgeNumarasi: '', faturaTarihi: '', saat: '', vknTckn: '11111111111', siparisNumarasi: '11861062951', not: 'Bu satış internet üzerinden yapılmıştır. Trendyol sipariş no: 11861062951.', malHizmetTable: [{}], odenecekTutar: 14299 },
  ...o,
});
const SIMDI = new Date('2026-12-03T09:30:00Z');
const baglam = (p, ek = {}) => ({ fetch: p.fetch, kok: 'https://earsivportal.efatura.gov.tr', token: 'tkn', simdi: SIMDI, bekle: async () => {}, ...ek });

for (const adet of [1, 5, 10, 20, 50, 100]) {
  await test(`QA06-GIB-TOPLU-${adet}: karma kanal grubu sırayla aktarılır, yeniden başlatmada taslak çoğalmaz`, async () => {
    const p = portal();
    const kanallar = ['trendyol', 'hepsiburada', 'web'];
    const bekle = async () => {};
    const secim = Array.from({ length: adet }, (_, i) => {
      const kanal = kanallar[i % kanallar.length];
      const siparisNo = `QA06-${i + 1000}`;
      const vknTckn = String(1234567000 + i);
      return paket({ kanal, anahtar: `${kanal}:${siparisNo}`, siparisNo, vknTckn,
        fatura: { ...paket().fatura, siparisNumarasi: siparisNo, not: '', vknTckn } });
    });
    const ilk = await G.aktarToplu(secim, baglam(p), { bekle });
    assert.equal(ilk.durdu, false);
    assert.deepEqual(Array.from(ilk.sonuclar, (r) => r.anahtar), secim.map((r) => r.anahtar));
    assert.ok(ilk.sonuclar.every((r) => r.durum === 'taslak'));
    assert.equal(new Set(ilk.sonuclar.map((r) => r.ettn)).size, adet);
    const ikinci = await G.aktarToplu(secim, baglam(p), { bekle });
    assert.equal(ikinci.kalan, 0);
    assert.ok(ikinci.sonuclar.every((r) => r.durum === 'mevcut'));
    assert.equal(p.istekler.filter((x) => x.cmd.endsWith('_OLUSTUR')).length, adet);
  });
}

await test('Taslak oluşur: önce liste, sonra oluştur, sonra yeni ETTN tek anlamlı bulunur; tarih/saat aktarım anında yazılır', async () => {
  const p = portal();
  const r = await G.aktar(paket(), baglam(p));
  assert.equal(r.durum, 'taslak');
  assert.match(r.ettn, /^aaaaaaaa-/);
  assert.equal(r.belgeNo, 'GIB2026000000000');
  // QA-04: son adımda oluşan taslak portaldan geri okunur (EARSIV_PORTAL_FATURA_GETIR)
  assert.deepEqual(p.istekler.map((x) => x.cmd), ['EARSIV_PORTAL_TASLAKLARI_GETIR', 'EARSIV_PORTAL_FATURA_OLUSTUR', 'EARSIV_PORTAL_TASLAKLARI_GETIR', 'EARSIV_PORTAL_FATURA_GOSTER', 'EARSIV_PORTAL_FATURA_GETIR']);
  const olustur = p.istekler[1];
  assert.equal(olustur.pageName, 'RG_BASITFATURA');
  assert.equal(olustur.token, 'tkn');
  assert.equal(olustur.url, 'https://earsivportal.efatura.gov.tr/earsiv-services/dispatch');
  assert.ok(!('faturaUuid' in olustur.jp), 'ETTN istemcide üretilmez, boş anahtar da gönderilmez (portal Düzenle ekranı)');
  assert.equal(olustur.jp.faturaTarihi, '03/12/2026');
  assert.match(olustur.jp.saat, /^12:30:\d{2}$/, 'Türkiye saatiyle');
  assert.equal(p.istekler[0].jp.baslangic, '27/11/2026', 'en fazla 7 günlük aralık');
  assert.equal(p.istekler[0].jp.hangiTip, '5000/30000');
});

await test('Mükerrer engeli: aynı sipariş için portalda belge varsa yenisi OLUŞTURULMAZ', async () => {
  const p = portal({
    belgeler: [{ ettn: 'bbbbbbbb-0000-4000-8000-000000000001', belgeNumarasi: 'GIB2026000000077', aliciVknTckn: '11111111111', onayDurumu: 'Onaylandı' }],
    ayrintilar: { 'bbbbbbbb-0000-4000-8000-000000000001': { siparisNumarasi: '11861062951' } },
  });
  const r = await G.aktar(paket(), baglam(p));
  assert.equal(r.durum, 'mevcut');
  assert.equal(r.belgeNo, 'GIB2026000000077');
  assert.ok(!p.istekler.some((x) => x.cmd === 'EARSIV_PORTAL_FATURA_OLUSTUR'));
});

await test('Silinmiş taslak ya da başka siparişin belgesi mükerrer sayılmaz', async () => {
  const p = portal({
    belgeler: [
      { ettn: 'cccccccc-0000-4000-8000-000000000001', belgeNumarasi: 'GIB2026000000010', aliciVknTckn: '11111111111', onayDurumu: 'Silinmiş' },
      { ettn: 'cccccccc-0000-4000-8000-000000000002', belgeNumarasi: 'GIB2026000000011', aliciVknTckn: '11111111111', onayDurumu: 'Onaylandı' },
    ],
    ayrintilar: { 'cccccccc-0000-4000-8000-000000000001': { siparisNumarasi: '11861062951' }, 'cccccccc-0000-4000-8000-000000000002': { siparisNumarasi: '99999', not: 'başka' } },
  });
  assert.equal((await G.aktar(paket(), baglam(p))).durum, 'taslak');
});

await test('Belirsiz: GİB "oluşturuldu" der ama yeni taslak tek anlamlı bulunamazsa tekrar denenmez', async () => {
  for (const o of [{ yeniTaslakSayisi: 2 }, { yeniTaslakSayisi: 0 }, { farkliAlici: true }]) {
    const p = portal(o);
    const r = await G.aktar(paket(), baglam(p));
    assert.equal(r.durum, 'belirsiz', JSON.stringify(o));
    assert.equal(p.istekler.filter((x) => x.cmd === 'EARSIV_PORTAL_FATURA_OLUSTUR').length, 1, 'yalnız bir kez oluşturma isteği');
  }
});

await test('Zaman aşımı / bağlantı kopması: oluşturma sırasında kopan istek "belirsiz" döner, kendiliğinden tekrar denenmez', async () => {
  const p = portal({ agKoptu: true });
  const r = await G.aktar(paket(), baglam(p));
  assert.equal(r.durum, 'belirsiz');
  assert.match(r.mesaj, /tekrar aktarmayın/);
  assert.equal(p.istekler.filter((x) => x.cmd === 'EARSIV_PORTAL_FATURA_OLUSTUR').length, 1);
});

await test('GİB hata verirse ya da oturum düşmüşse açık hata; oturum yoksa hiç istek yapılmaz', async () => {
  await assert.rejects(() => G.aktar(paket(), baglam(portal({ olusturHata: 'Alıcı soyadı boş olamaz' }))), (e) => e instanceof G.GibHatasi && /soyadı/.test(e.message));
  await assert.rejects(() => G.aktar(paket(), baglam(portal({ oturumDustu: true }))), /oturumu kapanmış/);
  const p = portal();
  await assert.rejects(() => G.aktar(paket(), baglam(p, { token: '' })), /giriş yapın/);
  assert.equal(p.istekler.length, 0);
  await assert.rejects(() => G.aktar({ ...paket(), kaynak: 'baska' }, baglam(portal())), /paketi tanınmadı/);
});

await test('Test portalı: liste isteği test türüyle yapılır', async () => {
  const p = portal();
  await G.aktar(paket(), baglam(p, { kok: 'https://earsivportaltest.efatura.gov.tr', test: true }));
  assert.equal(p.istekler[0].jp.hangiTip, 'Buyuk');
  assert.ok(p.istekler[0].url.startsWith('https://earsivportaltest.'));
});

await test('Eklenti izinleri: yalnız GİB portalı ve panelin Faturalar sayfası; şifre/çerez izni yok', async () => {
  const m = JSON.parse(fs.readFileSync(path.join(kok, 'araclar/gib-eklentisi/manifest.json'), 'utf8'));
  assert.equal(m.manifest_version, 3);
  assert.deepEqual(m.permissions, ['storage']);
  assert.ok(m.host_permissions.every((h) => /^https:\/\/earsivportal(test)?\.efatura\.gov\.tr\/\*$/.test(h)));
  const tum = JSON.stringify(m)
    + fs.readFileSync(path.join(kok, 'araclar/gib-eklentisi/gib.js'), 'utf8')
    + fs.readFileSync(path.join(kok, 'araclar/gib-eklentisi/gib-dosya.js'), 'utf8')
    + fs.readFileSync(path.join(kok, 'araclar/gib-eklentisi/gib-cekirdek.js'), 'utf8');
  for (const yasak of ['cookies', 'webRequest', 'sifre', 'password', 'SMSSIFRE', 'assos-login', '0lhozfib5410mp']) assert.ok(!tum.includes(yasak), 'eklentide olmamalı: ' + yasak);
});

/* ---------------- QA-04: oluşan taslak portaldan geri okunur ---------------- */

await test('QA04-GIB-01 Geri okuma: portal aynı değerleri verirse "taslak" + doğrulanan alanlar; ayrıntı isteği oluşan ETTN ile yapılır', async () => {
  const p = portal();
  const r = await G.aktar(paket(), baglam(p));
  assert.equal(r.durum, 'taslak');
  assert.deepEqual([...r.dogrulama.farklar], []);
  assert.deepEqual([...r.dogrulama.okunamayan], []);
  for (const a of ['alıcı kimlik no', 'sipariş no', 'toplam', 'satır sayısı']) assert.ok(r.dogrulama.tutan.includes(a), a);
  assert.match(r.mesaj, /geri okunarak doğrulandı/);
  const son = p.istekler.at(-1);
  assert.equal(son.cmd, 'EARSIV_PORTAL_FATURA_GETIR');
  assert.equal(son.jp.ettn, r.ettn);
});

await test('QA04-GIB-02 Portal tutarı/KDV/alıcıyı farklı kaydederse başarı DENMEZ: "belirsiz", İMZALAMAYIN, ETTN ve belge no saklanır, ikinci oluşturma yok', async () => {
  const durumlar = [
    [(d) => ({ ...d, odenecekTutar: '142.99' }), /toplam 142\.99 TL ≠ 14299\.00 TL/],
    [(d) => ({ ...d, vknTckn: '22222222222' }), /alıcı kimlik no farklı/],
    [(d) => ({ ...d, malHizmetTable: [] }), /satır sayısı 0 ≠ 1/],
    [(d) => ({ ...d, siparisNumarasi: '1', not: 'başka sipariş' }), /sipariş no farklı/],
  ];
  for (const [boz, desen] of durumlar) {
    const p = portal({ ayrintiBoz: boz });
    const r = await G.aktar(paket(), baglam(p));
    assert.equal(r.durum, 'belirsiz');
    assert.match(r.mesaj, desen);
    assert.match(r.mesaj, /İMZALAMAYIN/);
    assert.ok(r.ettn && r.belgeNo, 'portaldaki taslak izlenebilsin');
    assert.equal(p.istekler.filter((x) => x.cmd === 'EARSIV_PORTAL_FATURA_OLUSTUR').length, 1);
  }
  // KDV ve matrah paket içinde varsa onlar da karşılaştırılır
  const pk = paket({ fatura: { ...paket().fatura, hesaplanankdv: 245.45, matrah: 2454.55 } });
  const r = await G.aktar(pk, baglam(portal({ ayrintiBoz: (d) => ({ ...d, hesaplanankdv: '270.00' }) })));
  assert.equal(r.durum, 'belirsiz');
  assert.match(r.mesaj, /KDV 270\.00 ≠ 245\.45/);
});

await test('QA05-GIB-GOSTER Gerçek portal biçimi: FATURA_GOSTER HTML yanıtı (QR verisi, Sipariş No, satırlar) okunur ve doğrulanır', async () => {
  const html = (no, tutar) => '<html><div id="qrvalue"> {"vkntckn":"1111111111", "avkntckn":"11111111111 ", "no":"GIB1",\n "hesaplanankdv(20)":"2383.17", "kdvmatrah(20)":"11915.83", "odenecek":"' + tutar + '"}</div>'
    + '<td align="left"><span style="font-weight:bold; ">Sipariş No:</span></td><td align="left">' + no + '</td></tr>'
    + '<tr class="lineTableTr"><td class="lineTableTd">&nbsp;1</td><td class="lineTableTd">&nbsp;Ürün</td></tr><tr class="lineTableTr"><td class="lineTableTd">&nbsp;</td></tr></html>';
  const p = portal({ ayrintiYok: true, gosterHtml: () => html('11861062951', '14299') });
  const r = await G.aktar(paket({ fatura: { ...paket().fatura, hesaplanankdv: 2383.17, matrah: 11915.83 } }), baglam(p));
  assert.equal(r.durum, 'taslak', JSON.stringify(r.dogrulama));
  for (const a of ['alıcı kimlik no', 'sipariş no', 'toplam', 'satır sayısı', 'KDV', 'matrah']) assert.ok(r.dogrulama.tutan.includes(a), a);
  const yanlis = portal({ ayrintiYok: true, gosterHtml: () => html('11861062951', '142.99') });
  assert.equal((await G.aktar(paket(), baglam(yanlis))).durum, 'belirsiz');
});

await test('GIB-KDV0-07.12 Oluşturmanın hemen ardından portal KDV’yi 0 gösterip sonra doğru gösterirse yeniden okunur, "taslak" denir; hep 0 ise "belirsiz"', async () => {
  const html = (kdv) => '<html><div id="qrvalue"> {"avkntckn":"11111111111", "hesaplanankdv(20)":"' + kdv + '", "kdvmatrah(20)":"10867.68", "odenecek":"13041.22"}</div>'
    + '<td align="left"><span style="font-weight:bold; ">Sipariş No:</span></td><td align="left">11909946086</td></tr>'
    + '<tr class="lineTableTr"><td class="lineTableTd">&nbsp;1</td></tr></html>';
  const pk = paket({ siparisNo: '11909946086', toplam: 1304122, fatura: { ...paket().fatura, siparisNumarasi: '11909946086', hesaplanankdv: 2173.54, matrah: 10867.68 } });
  let n = 0; const beklemeler = [];
  const p = portal({ ayrintiYok: true, gosterHtml: () => html(++n === 1 ? '0' : '2173.54') });
  const r = await G.aktar(pk, baglam(p, { bekle: async (ms) => { beklemeler.push(ms); } }));
  assert.equal(r.durum, 'taslak', JSON.stringify(r.dogrulama));
  assert.ok(r.dogrulama.tutan.includes('KDV'));
  assert.equal(beklemeler.length, 1, 'bir kez beklenip yeniden okundu');
  const hep0 = portal({ ayrintiYok: true, gosterHtml: () => html('0') });
  const r2 = await G.aktar(pk, baglam(hep0));
  assert.equal(r2.durum, 'belirsiz');
  assert.match(r2.mesaj, /KDV 0\.00 ≠ 2173\.54/);
  assert.equal(hep0.istekler.filter((x) => x.cmd === 'EARSIV_PORTAL_FATURA_OLUSTUR').length, 1, 'yeniden okuma yeni taslak açmaz');
});

await test('QA04-GIB-03 Portal ayrıntısı okunamazsa (alan yok / DOM-API değişti / bağlantı koptu) başarı denmez', async () => {
  const r1 = await G.aktar(paket(), baglam(portal({ ayrintiYok: true })));
  assert.equal(r1.durum, 'belirsiz');
  assert.match(r1.mesaj, /okunamadı/);
  const r2 = await G.aktar(paket(), baglam(portal({ ayrintiBoz: (d) => ({ ...d, odenecekTutar: undefined, vergilerDahilToplamTutar: undefined }) })));
  assert.equal(r2.durum, 'belirsiz');
  assert.match(r2.mesaj, /ödenecek tutar/);
});

await test('QA04-GIB-04 Tutar biçimleri: 2700 / "2700.00" / "2.700,00" / "2700,00 TL" aynı okunur; çöp değer okunamaz', async () => {
  for (const v of [2700, '2700.00', '2.700,00', '2700,00 TL', ' 2700 ']) assert.equal(G.tutarOku(v), 2700, String(v));
  for (const v of [undefined, null, '', 'abc', NaN]) assert.equal(G.tutarOku(v), undefined, String(v));
});

await test('QA04-GIB-05 Alıcı adı büyük/küçük harf ve boşluk farkı uyumsuzluk sayılmaz (Türkçe İ/ı dahil)', async () => {
  const pk = paket({ fatura: { ...paket().fatura, aliciAdi: 'Ayşe İnci', aliciSoyadi: 'Yılmaz' } });
  const r = await G.aktar(pk, baglam(portal({ ayrintiBoz: (d) => ({ ...d, aliciAdi: 'AYŞE  İNCİ', aliciSoyadi: 'YILMAZ' }) })));
  assert.equal(r.durum, 'taslak');
  assert.ok(r.dogrulama.tutan.includes('alıcı adı'));
});

await test('GIB-TOPLU-01 Toplu aktarım sırayla çalışır; "taslak" ve "mevcut"ta devam eder, "belirsiz"de DURUR', async () => {
  const pk = (no, ad) => paket({ anahtar: 'trendyol:t-' + no, siparisNo: no, fatura: { ...paket().fatura, siparisNumarasi: no, aliciAdi: ad, aliciSoyadi: 'Yılmaz', not: 'Trendyol siparişi: ' + no } });
  const kayitlar = [];
  const p = portal();
  const r = await G.aktarToplu([pk('1001', 'Ayşe'), pk('1002', 'Fatma'), pk('1003', 'Zehra')], baglam(p), { bekle: async () => {}, kaydet: (x, s) => kayitlar.push([x.siparisNo, s.durum]) });
  assert.equal(r.durdu, false);
  assert.deepEqual(Array.from(r.sonuclar, (x) => x.durum), ['taslak', 'taslak', 'taslak']);
  assert.deepEqual(kayitlar, [['1001', 'taslak'], ['1002', 'taslak'], ['1003', 'taslak']], 'her sonuç hemen saklanır');
  assert.equal(p.istekler.filter((x) => x.cmd === 'EARSIV_PORTAL_FATURA_OLUSTUR').length, 3);
  // İkincisinde portal KDV'yi farklı gösterirse durur; üçüncüsü GÖNDERİLMEZ
  let n = 0;
  const p2 = portal({ ayrintiBoz: (d) => (++n === 2 ? { ...d, hesaplanankdv: '0.00' } : d) });
  const kdvli = (no, ad) => { const x = pk(no, ad); x.fatura.hesaplanankdv = 2173.54; return x; };
  const r2 = await G.aktarToplu([kdvli('2001', 'Ayşe'), kdvli('2002', 'Fatma'), kdvli('2003', 'Zehra')], baglam(p2), { bekle: async () => {} });
  assert.equal(r2.durdu, true);
  assert.equal(r2.kalan, 1);
  assert.deepEqual(Array.from(r2.sonuclar, (x) => x.durum), ['taslak', 'belirsiz']);
  assert.match(r2.sonuclar[1].mesaj, /KDV 0\.00 ≠ 2173\.54/);
  assert.equal(p2.istekler.filter((x) => x.cmd === 'EARSIV_PORTAL_FATURA_OLUSTUR').length, 2);
  // Portal oturumu düşerse hata ile durur
  const r3 = await G.aktarToplu([pk('3001', 'Ayşe'), pk('3002', 'Fatma')], baglam(portal({ oturumDustu: true })), { bekle: async () => {} });
  assert.equal(r3.durdu, true);
  assert.equal(r3.sonuclar[0].durum, 'hata');
});

await test('GIB-TOPLU-02 Mükerrer araması: 11111111111 alıcılı çok belge varken liste ad-soyad veriyorsa yalnız aynı adlı belgeler açılır; 40’tan sonraki eski belge de bulunur', async () => {
  const belgeler = []; const ayrintilar = {};
  for (let i = 0; i < 60; i++) {
    const ettn = `dddddddd-0000-4000-8000-${String(i).padStart(12, '0')}`;
    belgeler.push({ ettn, belgeNumarasi: `GIB20260000001${String(i).padStart(2, '0')}`, aliciVknTckn: '11111111111', aliciUnvanAdSoyad: i === 55 ? 'HAKAN AYDENİZ' : `Müşteri ${i}`, onayDurumu: 'Onaylanmadı' });
    ayrintilar[ettn] = { siparisNumarasi: i === 55 ? '11909958698' : String(9000 + i) };
  }
  const p = portal({ belgeler, ayrintilar });
  const pk = paket({ siparisNo: '11909958698', fatura: { ...paket().fatura, siparisNumarasi: '11909958698', aliciAdi: 'Hakan', aliciSoyadi: 'Aydeniz' } });
  const r = await G.aktar(pk, baglam(p));
  assert.equal(r.durum, 'mevcut', 'aynı sipariş ikinci kez gönderilmez');
  assert.equal(r.belgeNo, 'GIB2026000000155');
  assert.ok(!p.istekler.some((x) => x.cmd === 'EARSIV_PORTAL_FATURA_OLUSTUR'));
  assert.ok(p.istekler.filter((x) => x.cmd === 'EARSIV_PORTAL_FATURA_GOSTER').length <= 2, 'yalnız aynı adlı belge açıldı');
});

await test('Onaylı belge aynı GİB kökeninden ZIP olarak indirilir; HTML oturum yanıtı kaydedilmez', async () => {
  const belge = { ettn: 'aaaaaaaa-0000-4000-8000-000000000001', no: 'GIB2026000000001' };
  const bytes = new Uint8Array([80, 75, 3, 4, 1, 2]);
  const r = await G.onayliBelgeyiIndir(baglam({ fetch: async (adres, init) => {
    const url = new URL(adres);
    assert.equal(url.origin, 'https://earsivportal.efatura.gov.tr');
    assert.equal(url.pathname, '/earsiv-services/download');
    assert.equal(url.searchParams.get('cmd'), 'EARSIV_PORTAL_BELGE_INDIR');
    assert.equal(url.searchParams.get('ettn'), belge.ettn);
    assert.equal(url.searchParams.get('onayDurumu'), 'Onaylandı');
    assert.equal(init.redirect, 'error');
    return new Response(bytes);
  } }), belge);
  assert.equal(r.uzanti, 'zip');
  assert.deepEqual(r.veri, bytes);
  await assert.rejects(G.onayliBelgeyiIndir(baglam({ fetch: async () => new Response('<html>Giriş</html>') }), belge), /döndürmedi/);
  await assert.rejects(G.onayliBelgeyiIndir(baglam({ fetch: async () => { throw new Error('network'); } }, { kok: 'https://ornek.test' }), belge), /giriş yapın/);
});

await test('QA06-GIB-090 imzaliBelgeler: aralığı 7 günlük pencerelere böler, iki sınırı kapsar ve 59+ onaylı belgeyi kırpmaz', async () => {
  const pencereler = [];
  const gunBelgeleri = new Map();
  const ekle = (trGun, idx, onay = 'Onaylandı') => {
    const liste = gunBelgeleri.get(trGun) ?? [];
    liste.push({
      ettn: `eeeeeeee-0000-4000-8000-${String(idx).padStart(12, '0')}`,
      belgeNumarasi: `GIB2026000000${String(100 + idx).padStart(3, '0')}`,
      onayDurumu: onay,
      aliciUnvanAdSoyad: `Müşteri ${idx}`,
      belgeTarihi: trGun,
    });
    gunBelgeleri.set(trGun, liste);
  };
  ekle('17/11/2026', 1); // aralık dışı (öncesi)
  ekle('18/11/2026', 2); // alt sınır
  for (let i = 3; i <= 62; i++) ekle('25/11/2026', i); // ortada 60 onaylı belge
  ekle('07/12/2026', 63); // üst sınır
  ekle('07/12/2026', 2);  // aynı ETTN ikinci pencerede gelse bile tekilleştirilir
  ekle('07/12/2026', 90, 'Onaylanmadı'); // imza bekleyen taslak
  ekle('08/12/2026', 99); // aralık dışı (sonrası)

  const trToMs = (s) => { const [g, a, y] = s.split('/'); return Date.parse(`${y}-${a}-${g}T09:00:00.000Z`); };
  const sahte = {
    fetch: async (_url, init) => {
      const f = new URLSearchParams(init.body);
      const jp = JSON.parse(f.get('jp'));
      pencereler.push([jp.baslangic, jp.bitis]);
      const b0 = trToMs(jp.baslangic); const b1 = trToMs(jp.bitis);
      const donen = [];
      for (const [gun, arr] of gunBelgeleri) {
        const ms = trToMs(gun);
        if (ms >= b0 && ms <= b1) donen.push(...arr);
      }
      return new Response(JSON.stringify({ data: donen }));
    },
  };
  const sonuc = await G.imzaliBelgeler(baglam(sahte), '2026-11-18', '2026-12-07');
  assert.deepEqual(pencereler, [
    ['18/11/2026', '24/11/2026'],
    ['25/11/2026', '01/12/2026'],
    ['02/12/2026', '07/12/2026'],
  ]);
  assert.equal(sonuc.belgeler.length, 62, '50 satır kısıtı olmadan 62 onaylı belgenin tamamı dönmeli');
  assert.equal(sonuc.imzaBekleyen, 1);
  assert.ok(sonuc.belgeler.some((b) => b.no === 'GIB2026000000102'), 'alt sınır dahil');
  assert.ok(sonuc.belgeler.some((b) => b.no === 'GIB2026000000163'), 'üst sınır dahil');
  assert.ok(!sonuc.belgeler.some((b) => b.no === 'GIB2026000000101' || b.no === 'GIB2026000000199'), 'aralık dışı günler hariç');
  await assert.rejects(G.imzaliBelgeler(baglam(sahte), '2026-12-07', '2026-12-01'), /sonra olamaz/);
  pencereler.length = 0;
  const yillik = await G.imzaliBelgeler(baglam(sahte), '2025-12-01', '2026-12-07');
  assert.deepEqual(pencereler[0], ['01/12/2025', '07/12/2025']);
  assert.equal(pencereler.at(-1)[1], '07/12/2026');
  assert.ok(pencereler.length > 52);
  assert.ok(yillik.belgeler.some((b) => b.no === 'GIB2026000000163'));
});

console.log(`\n${gecen} geçti, ${kalan} kaldı`);
process.exit(kalan ? 1 : 0);
