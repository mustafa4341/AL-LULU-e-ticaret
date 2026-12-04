/**
 * QA-05 — Fatura taslağı düzeltme kuralları: adreste il/ilçe tekrarı, bireyselde satıcı bilgisinin alıcıya karışmaması,
 * değişiklik yoksa iz oluşmaması, GİB verisinde satıcı/alıcı ayrımı. Çalıştırma: node tests/qa05/fatura-duzelt.mjs
 */
import { test, bitir, yukle, assert } from '../qa04/_ortam.mjs';

const T = await yukle('/src/lib/faturaTaslak.ts');
const G = await yukle('/src/lib/gibPortal.ts');

const bireysel = { tip: 'bireysel', ad: 'Ayşe Örnek', tckn: '11111111111', tcknBilinmiyor: true, adres: 'Örnek Cad. Deneme Sitesi B Blok Kat 2 Daire 3 merkez sinop Merkez Sinop', il: 'Sinop', ilce: 'Merkez' };
const form = (o) => (ad) => (ad in o ? o[ad] : undefined);

await test('QA05-ADRES-01', 'Adresin sonundaki il/ilçe tekrarları silinir; ortadaki sözcüklere ve il/ilçe yoksa adrese dokunulmaz', async () => {
  assert.equal(T.adresTemizle(bireysel.adres, 'Sinop', 'Merkez'), 'Örnek Cad. Deneme Sitesi B Blok Kat 2 Daire 3');
  assert.equal(T.adresTemizle('Fatura Mah. Örnek Sk. No:4 İzmit Kocaeli', 'Kocaeli', 'İzmit'), 'Fatura Mah. Örnek Sk. No:4');
  assert.equal(T.adresTemizle('Sentetik Mah. Deneme Sk. No:1 Gölcük/Kocaeli', 'Kocaeli', 'Gölcük'), 'Sentetik Mah. Deneme Sk. No:1');
  assert.equal(T.adresTemizle('Sinop Yolu Cad. No 5', 'Sinop', 'Merkez'), 'Sinop Yolu Cad. No 5', 'ortadaki il adı kalır');
  assert.equal(T.adresTemizle('Kocaeli', 'Kocaeli', 'İzmit'), 'Kocaeli', 'adres boş kalacaksa silinmez');
  assert.equal(T.adresTemizle('Atatürk Cad. 3', undefined, undefined), 'Atatürk Cad. 3');
  assert.equal(T.adresTemizle('Çınar Sk. 2 Yenimahalle Ankara', 'ANKARA', 'YENİMAHALLE'), 'Çınar Sk. 2', 'Türkçe büyük/küçük harf');
});

await test('QA05-ADRES-02', 'GİB verisinde adres metni il/ilçe tekrarsız; il ve ilçe kendi alanlarında', async () => {
  const i = { kanal: 'trendyol', siparisNo: '1', belgeTuru: 'e-arsiv', alici: bireysel, satirlar: [{ ad: 'Zigon', adet: 1, kdvOrani: 10, dahil: 270000, haric: 245455, kdv: 24545 }], toplam: { matrah: 245455, kdv: 24545, genel: 270000 }, aciklama: '' };
  const v = G.gibFaturaVerisi(i);
  assert.equal(v.bulvarcaddesokak, 'Örnek Cad. Deneme Sitesi B Blok Kat 2 Daire 3');
  assert.equal(v.sehir, 'Sinop'); assert.equal(v.mahalleSemtIlce, 'Merkez');
});

await test('QA05-SATICI-01', 'Bireysel faturada kurumsal alanlara yazılan (ör. satıcının kendi unvanı ve vergi dairesi) kaydedilmez', async () => {
  const r = T.duzeltmeOku(form({ tip: 'bireysel', ad: 'Ayşe Örnek', tckn: '11111111111', firma: 'Satıcı Unvanı', vergiDairesi: 'Gölcük', vergiNo: '', il: 'Sinop', ilce: 'Merkez', adres: T.adresTemizle(bireysel.adres, 'Sinop', 'Merkez') }), bireysel);
  assert.deepEqual(r.degisenler, [], JSON.stringify(r.degisenler));
  assert.equal(r.duzeltme.firma, undefined); assert.equal(r.duzeltme.vergiDairesi, undefined);
});

await test('QA05-SATICI-02', 'GİB verisi bireyselde unvan/vergi dairesi göndermez, satıcı bilgisi hiç göndermez; kurumsalda yalnız alıcının firma bilgisi', async () => {
  const temel = { kanal: 'web', siparisNo: 'AL1', belgeTuru: 'e-arsiv', satirlar: [{ ad: 'X', adet: 1, kdvOrani: 20, dahil: 12000, haric: 10000, kdv: 2000 }], toplam: { matrah: 10000, kdv: 2000, genel: 12000 }, aciklama: '' };
  const b = G.gibFaturaVerisi({ ...temel, alici: { ...bireysel, firma: 'Yanlış', vergiDairesi: 'Gölcük' } });
  assert.equal(b.aliciUnvan, ''); assert.equal(b.vergiDairesi, ''); assert.equal(b.vknTckn, '11111111111');
  for (const k of Object.keys(b)) assert.doesNotMatch(k, /satici|saticiUnvan|saticiVkn/i, 'satıcı alanı gönderilmez');
  const k = G.gibFaturaVerisi({ ...temel, alici: { tip: 'kurumsal', ad: 'Ali Veli', firma: 'Örnek Ticaret Ltd. Şti.', vergiDairesi: 'İzmit', vergiNo: '1234567890', adres: 'X Mah. 1', il: 'Kocaeli', ilce: 'İzmit', tcknBilinmiyor: false } });
  assert.equal(k.aliciUnvan, 'Örnek Ticaret Ltd. Şti.'); assert.equal(k.vergiDairesi, 'İzmit'); assert.equal(k.vknTckn, '1234567890');
  assert.equal(k.aliciAdi, ''); assert.equal(k.aliciSoyadi, '');
});

await test('QA05-IZ-01', 'Formu hiç değiştirmeden göndermek değişiklik üretmez (temiz adresle dolu form "adres değişti" sayılmaz)', async () => {
  const r = T.duzeltmeOku(form({ tip: 'bireysel', ad: bireysel.ad, tckn: '', firma: '', vergiDairesi: '', vergiNo: '', il: 'Sinop', ilce: 'Merkez', adres: T.adresTemizle(bireysel.adres, 'Sinop', 'Merkez') }), bireysel);
  assert.deepEqual(r.degisenler, []);
});

await test('QA05-TCKN-01', 'TCKN boş → bilinmiyor (faturaya 11111111111); gerçek TCKN genel numarayla ezilmez', async () => {
  const gercek = { ...bireysel, tckn: '10000000146', tcknBilinmiyor: false };
  const r = T.duzeltmeOku(form({ tip: 'bireysel', ad: gercek.ad, il: 'Sinop', ilce: 'Merkez', adres: T.adresTemizle(gercek.adres, 'Sinop', 'Merkez') }), gercek);
  assert.deepEqual(r.degisenler, [], 'formda TCKN alanı yoksa gerçek numara kalır');
  const i = { kanal: 'web', siparisNo: 'AL1', belgeTuru: 'e-arsiv', alici: gercek, satirlar: [{ ad: 'X', adet: 1, kdvOrani: 20, dahil: 12000, haric: 10000, kdv: 2000 }], toplam: { matrah: 10000, kdv: 2000, genel: 12000 }, aciklama: '' };
  assert.equal(G.gibFaturaVerisi(i).vknTckn, '10000000146');
  assert.equal(G.gibFaturaVerisi({ ...i, alici: { ...gercek, tckn: '' } }).vknTckn, '11111111111');
});

await bitir('qa05-fatura-duzelt');
