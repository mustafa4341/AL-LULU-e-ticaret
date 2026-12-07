/**
 * STAB-01 Paket 7 (§7 / §8) — Web ödeme hunisi tanısı (08.12.2026).
 *
 * Canlı bulgu (Antigravity STAB-01 raporu, salt-okunur): 26–29 Kasım'da 5 gerçek kartlı web siparişi PayTR adımında
 * tamamlanmadı ve süre dolunca iptal oldu; panel yalnız "Ödeme başarısız" diyordu, müşterinin hangi adımda kaldığı
 * (3D doğrulama, banka reddi, vazgeçme, hiç sonuç gelmemesi) görünmüyordu.
 * Bu paket kanıtlar: PayTR başarısız bildirimindeki neden kodu imzayı bozmadan ve süzülerek saklanır; sipariş merkezi ve
 * sipariş ayrıntısı nedeni yazar; İş Merkezi son 14 günün hunisini tek görevde özetler. Hiçbir sipariş kendiliğinden
 * yeniden açılmaz, müşteriye bir şey gönderilmez, dış ağa çıkılmaz. Çalıştırma: node tests/opt/paytr-huni.mjs
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, yukle, assert, KOK, VERI } from '../qa04/_ortam.mjs';

const PT = await yukle('/src/lib/paytr.ts');
const PH = await yukle('/src/lib/paytrHata.ts');
const DEPO = await yukle('/src/lib/depo.ts');
const OZ = await yukle('/src/lib/ozTanilama.ts');
const F = await yukle('/src/lib/finans.ts');
const P = await yukle('/src/lib/pazaryeri.ts');
const FINANS = F.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [] });
const BAGLAM = { finans: FINANS, ayar: P.bosAyarlar(), firmalar: {}, webKargo: { ucret: 99, ucretsizEsik: 1999 } };
const oku = (d) => fs.readFileSync(path.join(KOK, d), 'utf8');

const AYAR = { id: '123456', key: 'qa-anahtar-paytr', salt: 'qa-tuz-paytr', origin: 'https://ornek.test', test: false };
const imza = (ref, durum, tutar) => crypto.createHmac('sha256', AYAR.key).update(ref + AYAR.salt + durum + tutar).digest('base64');
const form = (alanlar) => { const f = new FormData(); for (const [k, v] of Object.entries(alanlar)) f.append(k, v); return f; };
const REF = 'AL' + 'a'.repeat(32);
const bildirim = (ek = {}) => form({
  merchant_oid: REF, status: 'failed', total_amount: '129900', hash: imza(REF, 'failed', '129900'),
  payment_amount: '129900', payment_type: 'card', currency: 'TL', test_mode: '0', ...ek,
});

const GUN = 86_400_000;
const SIMDI = Date.parse('2026-12-08T12:00:00+03:00');
const siparis = (no, gunOnce, paytr, ek = {}) => ({
  no, token: crypto.randomBytes(16).toString('hex'), tarih: new Date(SIMDI - gunOnce * GUN).toISOString(), durum: 'odeme-bekliyor',
  musteri: { ad: 'Test', soyad: 'Alıcı', tel: '05550000000', eposta: 'alici@ornek.test' },
  teslimat: { il: 'Kocaeli', ilce: 'Gölcük', adres: 'Sentetik Mah. Deneme Sk. No:1' }, fatura: { tip: 'bireysel' },
  kalemler: [{ tip: 'urun', parcalar: [], indirim: 0, id: 'fissler-buhar-aparati-22', ad: 'Fissler Buhar Aparatı 22 cm', adet: 1, birimFiyat: 1299, toplam: 1299 }],
  urunlerToplami: 1299, setIndirimi: 0, sepetIndirimi: 0, kampanyaIndirimi: 0, kargo: 0, toplam: 1299, stokDusuldu: false,
  paytr: { ref: 'AL' + crypto.randomBytes(16).toString('hex'), test: false, beklemeBitis: SIMDI - gunOnce * GUN + 17 * 60_000, sonuc: 'bekliyor', ...paytr },
  gecmis: [{ tarih: new Date(SIMDI - gunOnce * GUN).toISOString(), durum: 'odeme-bekliyor' }],
  ...ek,
});

await test('PH-01', 'Başarısız bildirim: neden kodu ve mesajı imzaya dahil değil; imza aynı kalır, kod ve mesaj süzülerek döner', () => {
  const b = PT.paytrBildirimDogrula(AYAR, bildirim({ failed_reason_code: '2', failed_reason_msg: 'SMS\u0000 kodu\t\t<b>hatali</b>\u001f' }));
  assert.ok(b, 'geçerli imza kabul edilir');
  assert.equal(b.basarili, false);
  assert.equal(b.hataKodu, '2');
  assert.equal(b.hataMesaji, 'SMS kodu b hatali /b', 'kontrol karakteri ve HTML açısı ayıklanır, boşluk tekilleşir');
  assert.ok(!/[\u0000-\u001f<>]/.test(b.hataMesaji));
  assert.equal(PT.paytrBildirimDogrula(AYAR, bildirim({ failed_reason_msg: 'x'.repeat(500) })).hataMesaji.length, 200, 'mesaj 200 karakterle sınırlı');
});

await test('PH-02', 'Sayı olmayan kod saklanmaz; başarılı bildirimde neden alanları hiç dönmez; imza bozuksa bildirim reddedilir', () => {
  assert.equal(PT.paytrBildirimDogrula(AYAR, bildirim({ failed_reason_code: '6; DROP' })).hataKodu, undefined);
  const ok = PT.paytrBildirimDogrula(AYAR, form({
    merchant_oid: REF, status: 'success', total_amount: '129900', hash: imza(REF, 'success', '129900'),
    payment_amount: '129900', payment_type: 'card', currency: 'TL', failed_reason_code: '0', failed_reason_msg: 'olmamalı',
  }));
  assert.equal(ok.basarili, true);
  assert.equal('hataKodu' in ok || 'hataMesaji' in ok, false);
  assert.equal(PT.paytrBildirimDogrula(AYAR, bildirim({ hash: imza(REF, 'success', '129900') })), null, 'yanlış imza');
});

await test('PH-03', 'Kaynak dosya: paytr.ts ham kontrol karakteri içermez (git dosyayı "binary" saymaz)', () => {
  const ham = fs.readFileSync(path.join(KOK, 'src/lib/paytr.ts'));
  assert.equal(ham.includes(0), false, 'NUL baytı yok');
  assert.ok(!/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(ham.toString('utf8')));
});

await test('PH-04', 'Neden tablosu: PayTR kodları adımlara ayrılır; bilinmeyen kod uydurulmaz', () => {
  assert.deepEqual(['1', '2', '10'].map((k) => PH.paytrHataAciklamasi(k).adim), ['dogrulama', 'dogrulama', 'dogrulama']);
  assert.deepEqual(['0', '3', '8', '9', '11'].map((k) => PH.paytrHataAciklamasi(k).adim), ['banka', 'banka', 'banka', 'banka', 'banka']);
  assert.equal(PH.paytrHataAciklamasi('6').adim, 'vazgecti');
  assert.equal(PH.paytrHataAciklamasi('99').adim, 'teknik');
  assert.equal(PH.paytrHataAciklamasi('5').ad, 'PayTR kodu 5', 'belgede olmayan kod açıklanmaz');
  assert.equal(PH.paytrHataAciklamasi(undefined).ad, 'Neden bildirilmedi');
});

await test('PH-05', 'Bildirim işlenince neden siparişe yazılır; sipariş iptal olur ve stok değişmez; aynı bildirim tekrar gelirse "tekrar"', async () => {
  const s = siparis('AL-PH-1', 0, { ref: REF, beklemeBitis: Date.now() + 10 * 60_000 });
  fs.writeFileSync(path.join(VERI, 'siparisler.json'), JSON.stringify([s]));
  fs.copyFileSync(path.join(KOK, 'veri/magaza.json'), path.join(VERI, 'magaza.json'));
  const once = JSON.parse(fs.readFileSync(path.join(VERI, 'magaza.json'), 'utf8')).urunler.find((u) => u.id === 'fissler-buhar-aparati-22')?.stok;
  const b = PT.paytrBildirimDogrula(AYAR, bildirim({ failed_reason_code: '6', failed_reason_msg: 'Musteri odeme sayfasindan ayrildi' }));
  const r = await DEPO.paytrSonuclandir(b);
  assert.notEqual(r.durum, 'bulunamadi');
  const kayit = (await DEPO.siparisleriOku(true)).find((x) => x.no === 'AL-PH-1');
  assert.deepEqual([kayit.durum, kayit.paytr.sonuc, kayit.paytr.hataKodu, kayit.paytr.hataMesaji], ['iptal', 'basarisiz', '6', 'Musteri odeme sayfasindan ayrildi']);
  const sonra = JSON.parse(fs.readFileSync(path.join(VERI, 'magaza.json'), 'utf8')).urunler.find((u) => u.id === 'fissler-buhar-aparati-22')?.stok;
  assert.equal(sonra, once, 'başarısız ödeme stoğa dokunmaz');
  assert.equal((await DEPO.paytrSonuclandir(b)).durum, 'tekrar');
});

await test('PH-06', 'Huni: test ödemesi ve 14 günden eski sipariş sayılmaz; başarısız (neden adımına göre), bildirimsiz terk ve bekleyen ayrılır', () => {
  const liste = [
    siparis('A1', 1, { sonuc: 'odendi' }, { durum: 'odendi' }),
    siparis('A2', 2, { sonuc: 'basarisiz', hataKodu: '2' }, { durum: 'iptal' }),
    siparis('A3', 3, { sonuc: 'basarisiz', hataKodu: '0' }, { durum: 'iptal' }),
    siparis('A4', 3, { sonuc: 'basarisiz', hataKodu: '0' }, { durum: 'iptal' }),
    siparis('A5', 4, { sonuc: 'bekliyor' }, { durum: 'iptal' }), // süre doldu, PayTR'den hiç sonuç gelmedi
    siparis('A6', 0, { sonuc: 'bekliyor', beklemeBitis: SIMDI + 5 * 60_000 }), // ödeme penceresi hâlâ açık
    siparis('A7', 1, { sonuc: 'basarisiz', hataKodu: '6', test: true }, { durum: 'iptal' }), // test ödemesi
    siparis('A8', 20, { sonuc: 'basarisiz', hataKodu: '6' }, { durum: 'iptal' }), // pencere dışı
    { ...siparis('A9', 1, {}), paytr: undefined, durum: 'odeme-bekliyor' }, // havale: kartlı huniye girmez
  ];
  const h = PH.webOdemeHunisi(liste, SIMDI, 14);
  assert.deepEqual([h.baslatilan, h.odendi, h.basarisiz, h.bildirimsiz, h.bekleyen], [6, 1, 3, 1, 1]);
  assert.deepEqual(h.adimlar, { dogrulama: 1, banka: 2, vazgecti: 0, teknik: 0 });
  assert.deepEqual(h.kodlar.map((k) => [k.kod, k.sayi]), [['0', 2], ['2', 1]]);
  assert.equal(h.kayipTutar, 4 * 1299);
  assert.equal(h.kayipKisi, 1, 'hepsi aynı telefondan: tek kişi');
  const ozet = PH.huniOzeti(h);
  assert.match(ozet, /1 sipariş ödeme penceresinde kaldı/);
  assert.match(ozet, /1 3d doğrulama \(3D SMS kodu hatalı 1\)/);
  assert.match(ozet, /2 banka \/ kart \(Banka reddetti 2\)/);
});

await test('PH-07', 'İş Merkezi: tek görev (inceleme), web siparişlerinin iptal sekmesine gider; kayıp yoksa görev yok', () => {
  const g = (web) => OZ.ozTanilama({
    magaza: { urunler: [] }, webSiparisleri: web, pazar: [], finans: FINANS, baglam: BAGLAM, webAyrilan: new Map(), simdi: SIMDI,
  }).filter((x) => x.kod === 'web-odeme-tamamlanmadi');
  const baskaKisi = { musteri: { ad: 'Diğer', soyad: 'Alıcı', tel: '0 (532) 111 22 33', eposta: 'diger@ornek.test' } };
  const kayipli = g([siparis('B1', 1, { sonuc: 'basarisiz', hataKodu: '1' }, { durum: 'iptal', ...baskaKisi }), siparis('B2', 2, { sonuc: 'bekliyor' }, { durum: 'iptal' })]);
  assert.equal(kayipli.length, 1);
  assert.deepEqual([kayipli[0].sayi, kayipli[0].kesinlik, kayipli[0].grup, kayipli[0].ton, kayipli[0].url],
    [2, 'inceleme', 'red', 'turuncu', '/yonetim/siparisler?durum=iptal&kanal=web']);
  assert.match(kayipli[0].ad, /2 web ödemesi tamamlanmadı · 2 farklı kişi \(2 denemeden 0 ödendi\)/);
  // Canlıdaki durum (26–29.11): bütün başarısız denemeler aynı telefondan → turuncu alarm değil, gri bilgi
  const tekKisi = g([1, 2, 3].map((n) => siparis('C' + n, n, { sonuc: 'basarisiz' }, { durum: 'iptal' })));
  assert.deepEqual([tekKisi[0].sayi, tekKisi[0].ton], [3, 'gri']);
  assert.match(tekKisi[0].ad, /hepsi aynı kişiden/);
  assert.match(tekKisi[0].aciklama, /kendi denemenizse dikkate almayın/);
  assert.equal(g([siparis('B3', 1, { sonuc: 'odendi' }, { durum: 'odendi' })]).length, 0);
});

await test('PH-08', 'Ekranlar nedeni gösterir: sipariş merkezi etiketi ve sipariş ayrıntısı ortak tabloyu kullanır; ödeme süresi PayTR süresinden uzun', () => {
  assert.match(oku('src/lib/siparisMerkezi.ts'), /paytrHataAciklamasi\(s\.paytr\.hataKodu\)\.ad/);
  const ayrinti = oku('src/pages/yonetim/siparisler/[no].astro');
  assert.match(ayrinti, /paytrHataAciklamasi\(s\.paytr\.hataKodu\)/);
  assert.match(ayrinti, /odemeNedeni\.aciklama/);
  // Stok ayrımı (beklemeBitis) PayTR penceresinden (timeout_limit) 2 dk uzun: geç gelen başarılı ödeme yine işlenir
  assert.match(oku('src/pages/api/siparis.ts'), /beklemeBitis: tarih\.getTime\(\) \+ \(PAYTR_SURE_DK \+ 2\) \* 60_000/);
  assert.match(oku('src/lib/paytr.ts'), /timeout_limit: String\(PAYTR_SURE_DK\)/);
});

await bitir('stab01-paytr-huni');
