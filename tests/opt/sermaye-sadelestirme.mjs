/**
 * STAB-01 Paket 8–9 (§8 operasyonel sadeleştirme, §7 sermaye verimliliği) — 08.12.2026.
 *
 * Canlı bulgular (Antigravity STAB-01 raporu, salt-okunur): 24 üründe ~125 bin TL stok sermayesi bağlı, bunun ~%70'i 14 gün
 * satış görmeyen 15 üründe; hiçbir ekran bunu göstermiyordu. Trendyol reklam kesintisi ceza/diğer ile karışıktı.
 * "Dünün günü kapatılmadı" uyarısı 14 günde hiç kullanılmayan bir özellik için her sabah çıkıyordu; otomasyon özetleri artık
 * var olmayan menülere yönlendiriyordu.
 * Bu paket kanıtlar: sermaye hesabı yalnız olgudur (tahmin yok, maliyetsiz ürün 0 sayılmaz, taslak/örnek kart sayılmaz),
 * reklam kesintisi ayrı toplanır, gün kapatma hatırlatması yalnız özelliği kullanan işletmede çıkar, otomasyon mesajlarındaki
 * menü yolları gerçek menüde vardır. Dış ağa çıkmaz. Çalıştırma: node tests/opt/sermaye-sadelestirme.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, yukle, assert, KOK } from '../qa04/_ortam.mjs';

const S = await yukle('/src/lib/sermaye.ts');
const F = await yukle('/src/lib/finans.ts');
const O = await yukle('/src/lib/onMuhasebe.ts');
const { BOS_URUN } = await yukle('/src/lib/yonetimUrun.ts');
const oku = (d) => fs.readFileSync(path.join(KOK, d), 'utf8');

const urun = (id, ek = {}) => ({ ...structuredClone(BOS_URUN), id, durum: 'yayinda', marka: 'QA', ad: id, kisaAd: id, kategoriler: ['tencere'], fiyat: 2100, stok: 5, ...ek });
const finansYap = (ek = {}) => F.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [], ...ek });
const hb = (maliyet) => ({ kategori: 'elle', oranBp: 1200, desi: 3, kdv: 20, ...(maliyet === undefined ? {} : { maliyet }), paketleme: 6000 });
const satis = (urunId, gun, adet = 1, tur = 'satis') => ({ tur, urunId, gun, adet, kanal: 'trendyol', siparisNo: 'S-' + urunId + gun });
const BUGUN = '2026-12-08';

await test('SR-01', 'Bağlı sermaye = stok × güncel alış maliyeti (KDV hariç); taslak ve stoksuz ürün sayılmaz; maliyetsiz ürün 0 sayılmaz, ayrı listelenir', () => {
  const urunler = [
    urun('u1', { stok: 3 }), urun('u2', { stok: 10 }), urun('u3', { stok: 4 }),
    urun('ornek', { stok: 20, durum: 'taslak' }), urun('bos', { stok: 0 }), urun('gizli', { stok: 2, durum: 'gizli' }),
  ];
  const f = finansYap({ hbUrunler: { u1: hb(1_000_000), u2: hb(50_000), u3: hb(undefined), ornek: hb(10_000), bos: hb(99_000), gizli: hb(20_000) } });
  const s = S.stokSermayesi(urunler, f, [satis('u1', '2026-12-07')], BUGUN, 30);
  assert.equal(s.bagli, 3 * 1_000_000 + 10 * 50_000 + 2 * 20_000, 'gizli ürünün fiziksel stoğu sermayedir; taslak/örnek kart değildir');
  assert.equal(s.stokAdedi, 3 + 10 + 4 + 2);
  assert.deepEqual(s.urunler.map((x) => x.id), ['u1', 'u2', 'gizli', 'u3'], 'büyükten küçüğe, maliyetsiz en sonda');
  assert.deepEqual(s.maliyetsiz.map((x) => x.id), ['u3']);
});

await test('SR-02', 'Hareketsiz stok: son 30 günde satışı olmayan ürün; pencere dışı satış ve iade satırı satış sayılmaz; maliyetsiz ürün hareketsiz toplamına girmez', () => {
  const urunler = [urun('u1', { stok: 1 }), urun('u2', { stok: 2 }), urun('u3', { stok: 3 }), urun('u4', { stok: 1 })];
  const f = finansYap({ hbUrunler: { u1: hb(100_000), u2: hb(200_000), u3: hb(300_000), u4: hb(undefined) } });
  const defter = [satis('u1', '2026-11-09'), satis('u2', '2026-11-08'), satis('u3', '2026-12-01', 1, 'iade'), satis('u1', '2026-12-09')];
  const s = S.stokSermayesi(urunler, f, defter, BUGUN, 30);
  assert.deepEqual(s.urunler.find((x) => x.id === 'u1').satilan, 1, '09.11 pencerenin ilk günü; 09.12 gelecekte');
  assert.deepEqual(s.hareketsiz.map((x) => x.id), ['u3', 'u2'], 'u2 pencere dışı, u3 yalnız iade');
  assert.equal(s.hareketsizSermaye, 3 * 300_000 + 2 * 200_000);
});

await test('SR-03', 'Güncel maliyet: kayıtlı maliyet yoksa maliyet tarihçesindeki bugüne kadarki son kayıt; gelecekteki kayıt kullanılmaz', () => {
  const f = finansYap({ hbUrunler: { u1: hb(undefined) }, maliyetGecmisi: { u1: [
    { an: '2026-11-01T00:00:00.000Z', maliyet: 70_000 }, { an: '2026-12-01T00:00:00.000Z', maliyet: 80_000 }, { an: '2027-01-01T00:00:00.000Z', maliyet: 99_000 },
  ] } });
  assert.equal(S.guncelBirimMaliyet(f, 'u1', Date.parse('2026-12-08T12:00:00Z')), 80_000);
  assert.equal(S.guncelBirimMaliyet(finansYap({ hbUrunler: { u1: hb(65_000) } }), 'u1', Date.now()), 65_000);
});

await test('SR-04', 'Trendyol reklam kesintisi: yalnız sipariş dışı faturanın reklam parçaları, dönem içinde; ceza ve kargo karışmaz', () => {
  const parca = (tarih, diger, altTur, kargo = 0) => ({ tarih: Date.parse(tarih), odenen: true, brut: 0, indirim: 0, iade: 0, komisyon: 0, hizmet: 0, kargo, diger, banka: 0, stopaj: 0,
    kaynak: { id: 'k' + tarih + altTur, servis: 'otherfinancials', hamTur: 'DeductionInvoices', borc: diger + kargo, alacak: 0, altTur, durum: 'islendi' } });
  const f = finansYap({ trendyol: [
    { id: 'TY-K-1', tarih: '2026-12-02', brut: 0, indirim: 0, iade: 0, komisyon: 0, hizmet: 0, kargo: 12_000, diger: 85_000, parcalar: {
      a: parca('2026-12-02T10:00:00+03:00', 60_000, 'reklam'), b: parca('2026-12-03T10:00:00+03:00', 25_000, 'ceza'), c: parca('2026-12-03T10:00:00+03:00', 0, 'kargo', 12_000),
    } },
    { id: 'TY-K-2', tarih: '2026-11-20', brut: 0, indirim: 0, iade: 0, komisyon: 0, hizmet: 0, kargo: 0, diger: 40_000, parcalar: { a: parca('2026-11-20T10:00:00+03:00', 40_000, 'reklam') } },
    { id: 'TY-123', tarih: '2026-12-02', brut: 100_000, indirim: 0, iade: 0, komisyon: 0, hizmet: 0, kargo: 0, diger: 5_000, parcalar: { a: parca('2026-12-02T10:00:00+03:00', 5_000, 'reklam') } },
  ] });
  assert.equal(O.tyReklamKesintisi(f, '2026-12-01', '2026-12-31'), 60_000);
  assert.equal(O.tyReklamKesintisi(f, '2026-11-01', '2026-12-31'), 100_000);
});

await test('SD-01', '"Dünün günü kapatılmadı" yalnız gün kapatmayı kullanan işletmede çıkar; hiç kullanılmadıysa her sabah uyarı yok', () => {
  const dun = F.finansGunu(Date.now() - 86_400_000);
  const defter = [{ ...satis('u1', dun), durum: 'kesin' }];
  const m = { urunler: [] };
  assert.ok(!O.gorevler(finansYap(), defter, m).some((g) => g.kod === 'gun'), 'kapaliGunler boş: uyarı yok');
  const kullanan = finansYap({ kapaliGunler: [{ gun: '2026-11-01', kapanis: '2026-11-02T08:00:00Z', ozet: {} }] });
  assert.ok(O.gorevler(kullanan, defter, m).some((g) => g.kod === 'gun'), 'daha önce gün kapatılmışsa hatırlatma sürer');
  kullanan.kapaliGunler.push({ gun: dun, kapanis: new Date().toISOString(), ozet: {} });
  assert.ok(!O.gorevler(kullanan, defter, m).some((g) => g.kod === 'gun'), 'dün kapatıldıysa uyarı kalkar');
});

await test('SD-02', 'Otomasyon özetleri gerçek menüye yönlendirir: eski menü adları yok, anılan menü öğeleri panel menüsünde var', () => {
  const ot = oku('src/lib/otomasyon.ts');
  for (const eski of ['Trendyol iade ve sorular', 'Hepsiburada iade ve sorular', 'Finans › Hepsiburada › Komisyonlar', 'Satış kanalları › Hepsiburada ilanları', 'Satış kanalları › Trendyol ilanları']) {
    assert.ok(!ot.includes(eski), 'eski yol kaldı: ' + eski);
  }
  const menu = oku('src/lib/panelNavigasyon.ts');
  for (const ad of ['Müşteri soruları', 'İade ve iptaller', 'Ürün eşleştirme', 'İlan yönetimi', 'Fiyatlandırma']) assert.ok(menu.includes(`ad: '${ad}'`), 'menüde yok: ' + ad);
  for (const yol of ['Siparişler › Müşteri soruları', 'Siparişler › İade ve iptaller', 'Satış Kanalları › Ürün eşleştirme', 'Satış Kanalları › İlan yönetimi']) assert.ok(ot.includes(yol), 'yeni yol yazılmadı: ' + yol);
});

await test('SD-03', 'Panel istekleri vitrinin "çok satan" sorgusunu çalıştırmaz (yalnız vitrin sayfaları)', () => {
  assert.match(oku('src/middleware.ts'), /katalogDosyasi \|\| panel \? undefined : satisAdetleri\(\)/);
});

await test('SR-05', 'Ekranlar: Finans özeti "Para ve borç" kartında sermaye + ayrıntı (yeni sayfa yok); kârlılıkta reklam/TACoS; tahmin üretilmez', () => {
  const ozet = oku('src/pages/yonetim/finans/index.astro');
  assert.match(ozet, /stokSermayesi\(v\.magaza\.urunler, finans, defter, bugun, 30\)/);
  assert.match(ozet, /Stokta bağlı sermaye/);
  assert.match(ozet, /tahmini yapılmaz/);
  const k = oku('src/pages/yonetim/finans/karlilik.astro');
  assert.match(k, /tyReklamKesintisi\(finans, bas, son\)/);
  assert.match(k, /TACoS/);
  assert.ok(!/siparis(Ver|Oner)|tedarikOneri|talepTahmin/i.test(oku('src/lib/sermaye.ts').replace(/\/\*[\s\S]*?\*\//g, '')), 'sermaye modülünde talep tahmini/sipariş önerisi yok');
});

await bitir('stab01-sermaye-sadelestirme');
