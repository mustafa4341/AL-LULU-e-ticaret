/**
 * OPT-06 / P1-1 — İş Merkezi öz-tanılama, kargo SLA aciliyeti, öncelik sırası ve tekilleştirme (06.12.2026).
 * Kurallar yalnız okur: testler hiçbir kuralın veri değiştirmediğini de doğrular. Dış ağa çıkmaz, canlı veriye dokunmaz.
 * Çalıştırma: node tests/opt/is-merkezi.mjs
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, yukle, assert, KOK } from '../qa04/_ortam.mjs';

const T = await yukle('/src/lib/ozTanilama.ts');
const F = await yukle('/src/lib/finans.ts');
const P = await yukle('/src/lib/pazaryeri.ts');
const PI = await yukle('/src/lib/panelIsleri.ts');
const { BOS_URUN } = await yukle('/src/lib/yonetimUrun.ts');

const SIMDI = Date.parse('2026-12-07T10:30:00+03:00'); // Pazartesi 10:30 İstanbul
const urun = (id, ek = {}) => ({ ...structuredClone(BOS_URUN), id, durum: 'yayinda', marka: 'QA', ad: id, kisaAd: id, kategoriler: ['tencere'], fiyat: 2100, stok: 5, ...ek });
const finansYap = (ek = {}) => {
  const f = F.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [], ...ek });
  f.onMuhasebe.posOranBp = 300; f.onMuhasebe.posVergi = 'kdv-dahil'; f.onMuhasebe.webKargoFirmasi = 'aras'; f.onMuhasebe.tyKargoFirmasi = 'dhl';
  f.hbAyar.kargoFirmasi = 'aras';
  return f;
};
const webSiparis = (no, tarih, ek = {}) => ({
  no, tarih, durum: 'odendi', musteri: { ad: 'A', soyad: 'B', tel: '0532 111 22 33', eposta: 'a@b.c' }, toplam: 1500,
  kalemler: [], gecmis: [{ durum: 'odendi', tarih }], ...ek,
});
function girdi({ urunler = [urun('u1', { stok: 5 })], finans = finansYap({ hbUrunler: { u1: { kategori: 'elle', oranBp: 1200, desi: 3, kdv: 20, maliyet: 100000, paketleme: 6000 } } }), web = [], ayrilan = new Map(), hataliEposta = 0, ayar = P.bosAyarlar() } = {}) {
  return { magaza: { urunler }, webSiparisleri: web, pazar: [], finans, baglam: { finans, ayar, firmalar: {}, webKargo: { ucret: 99, ucretsizEsik: 1999 } }, webAyrilan: ayrilan, hataliEposta, simdi: SIMDI };
}
const bul = (l, kod) => l.find((x) => x.kod === kod);

await test('OPT06-TANI-01', 'Temiz veride hiçbir öz-tanılama görevi çıkmaz (uyarı yorgunluğu yok)', async () => {
  const l = T.ozTanilama(girdi());
  assert.deepEqual(l.filter((x) => x.kod !== 'eski-tarife' && x.kod !== 'gelir-vergisi').map((x) => x.kod), []);
});

await test('OPT06-TANI-02', 'Mükerrer: aynı telefon + aynı tutar 15 dk içinde → ŞÜPHE (16. dakika ya da farklı tutar → yok); hiçbir sipariş değişmez', async () => {
  const web = [webSiparis('AL-1', '2026-12-07T09:00:00+03:00'), webSiparis('AL-2', '2026-12-07T09:14:00+03:00'), webSiparis('AL-3', '2026-12-07T09:40:00+03:00'), webSiparis('AL-4', '2026-12-07T09:41:00+03:00', { toplam: 1600 })];
  const once = JSON.stringify(web);
  const t = bul(T.ozTanilama(girdi({ web })), 'mukerrer-siparis');
  assert.equal(t.sayi, 1);
  assert.equal(t.kesinlik, 'supheli');
  assert.match(t.aciklama, /AL-1 \/ AL-2/);
  assert.equal(JSON.stringify(web), once, 'kural veriyi değiştirmemeli');
  assert.equal(bul(T.ozTanilama(girdi({ web: [web[0], { ...web[1], durum: 'iptal' }] })), 'mukerrer-siparis'), undefined, 'iptal edilen ikinci sipariş sayılmaz');
});

await test('OPT06-TANI-03', 'Mükerrer alış faturası KESİN; stok < web ayrılan KESİN kırmızı', async () => {
  const fat = { id: '11111111-1111-4111-8111-111111111111', tedarikciId: '22222222-2222-4222-8222-222222222222', no: 'ABC2026000000001', tarih: '2026-12-01', durum: 'onayli', kalemler: [], toplam: 0 };
  const f = finansYap();
  f.alisFaturalari = [fat, { ...fat, id: '33333333-3333-4333-8333-333333333333' }];
  const t = bul(T.ozTanilama(girdi({ finans: f })), 'mukerrer-alis');
  assert.equal(t.kesinlik, 'kesin');
  assert.equal(t.sayi, 1);
  const s = bul(T.ozTanilama(girdi({ urunler: [urun('u1', { stok: 1 })], ayrilan: new Map([['u1', 2]]) })), 'stok-ayrilan');
  assert.equal(s.ton, 'kirmizi');
  assert.equal(s.sayi, 1);
});

await test('OPT06-TANI-04', 'Geçici fatura numarası (TY-/HB-) yakalanır; gerçek GİB numarası yakalanmaz', async () => {
  assert.equal(T.geciciFaturaNo('TY-11899558718'), true);
  assert.equal(T.geciciFaturaNo('HB-5551879537'), true);
  assert.equal(T.geciciFaturaNo('GIB2026000000051'), false);
  const kayit = (no) => ({ id: crypto.randomUUID(), kanal: 'trendyol', kayit: 'trendyol-1', siparisNo: '1', no, tarih: '2026-12-01', alici: 'X', matrah: 1, kdv: 0, toplam: 1, olusturma: '' });
  const f = finansYap({ faturalar: [kayit('TY-1'), kayit('HB-2'), kayit('GIB2026000000051')] });
  assert.equal(bul(T.ozTanilama(girdi({ finans: f })), 'gecici-fatura-no').sayi, 2);
});

await test('OPT06-TANI-05', 'Maliyet KDV hariç satış fiyatını aşarsa şüphe; son 30 günde > %40 maliyet sapması inceleme', async () => {
  const f = finansYap({ hbUrunler: { u1: { kategori: 'elle', oranBp: 1200, desi: 3, kdv: 20, maliyet: 180000, paketleme: 6000 } } });
  assert.equal(bul(T.ozTanilama(girdi({ finans: f })), 'maliyet-yuksek').sayi, 1, '2.100 TL ürün, KDV hariç 1.750 TL < 1.800 TL alış');
  const g = finansYap({ hbUrunler: { u1: { kategori: 'elle', oranBp: 1200, desi: 3, kdv: 20, maliyet: 100000, paketleme: 6000 } },
    maliyetGecmisi: { u1: [{ an: '2026-11-20T00:00:00Z', maliyet: 60000 }, { an: '2026-12-05T00:00:00Z', maliyet: 100000 }] } });
  const t = bul(T.ozTanilama(girdi({ finans: g })), 'maliyet-sapma');
  assert.equal(t.kesinlik, 'inceleme');
  assert.match(t.aciklama, /600 TL → 1\.000 TL/);
});

await test('OPT06-TANI-06', 'Hakediş farkı yalnız 1 TL üstünde; türü tanınmayan Trendyol hareketi ayrı görev', async () => {
  const satir = (id, banka) => ({ id, tarih: '2026-12-01', brut: 100000, indirim: 0, iade: 0, komisyon: 15000, hizmet: 0, kargo: 10000, diger: 0, stopaj: 0, banka });
  const f = finansYap({ trendyol: [satir('TY-1', 75000), satir('TY-2', 74950), satir('TY-3', 74000)] });
  const t = bul(T.ozTanilama(girdi({ finans: f })), 'hakedis-farki');
  assert.equal(t.sayi, 1, '50 kuruş fark sayılmaz, 10 TL sayılır');
  assert.match(t.aciklama, /−?10 TL|-10 TL/);
  const g = finansYap({ trendyolBekleyen: { x: { tarih: 1, odenen: false, brut: 0, indirim: 0, iade: 0, komisyon: 0, hizmet: 0, kargo: 0, diger: 0, banka: 0, kaynak: { id: 'x', servis: 'otherfinancials', hamTur: 'YeniTur', borc: 0, alacak: 0, durum: 'siniflandirilmadi' } } } });
  assert.equal(bul(T.ozTanilama(girdi({ finans: g })), 'siniflanmamis').sayi, 1);
});

await test('OPT06-TANI-07', 'Reddedilen fiyat (fiyatHata) kanal başına kırmızı; gönderilemeyen e-posta görünür', async () => {
  const ayar = P.bosAyarlar();
  ayar.kanallar.trendyol.urunler.u1 = { kod: 'TY-1', satista: true, fiyatTakip: false, komisyonBp: 1500, fiyatHata: 'Fiyat aralık dışında' };
  const l = T.ozTanilama(girdi({ ayar, hataliEposta: 2 }));
  assert.equal(bul(l, 'fiyat-red:trendyol').ton, 'kirmizi');
  assert.match(bul(l, 'fiyat-red:trendyol').aciklama, /aralık dışında/);
  assert.equal(bul(l, 'eposta-hata').sayi, 2);
});

await test('OPT06-TANI-08', 'Zararına aktif ürün kırmızı (ortak motor); gerekçeyle onaylanan fiyat ayrı bilgi satırına iner', async () => {
  const f = finansYap({ hbUrunler: { u1: { kategori: 'elle', oranBp: 1200, desi: 3, kdv: 20, maliyet: 170000, paketleme: 6000 } } });
  const z = bul(T.ozTanilama(girdi({ finans: f })), 'fiyat-zarar');
  assert.equal(z.ton, 'kirmizi');
  assert.match(z.aciklama, /Web/);
  f.fiyatOnaylari = [{ an: '2026-12-06T10:00:00Z', kanal: 'web', urunId: 'u1', ad: 'QA u1', fiyat: 210000, tur: 'zarar', gerekce: 'stok eritme', kaynak: 'test' }];
  const l = T.ozTanilama(girdi({ finans: f }));
  assert.equal(bul(l, 'fiyat-zarar'), undefined);
  assert.equal(bul(l, 'fiyat-zarar-onayli').ton, 'gri');
});

await test('OPT06-TANI-09', 'KDV çelişkisi inceleme uyarısıdır (hata değil); gelir vergisi: yıl sonuna 30 günden az kala yeni yıl dilimi yoksa bilgi', async () => {
  const ayar = P.bosAyarlar();
  ayar.kanallar.trendyol.ilanlar.u1 = { kdv: 10 };
  const f = finansYap({ hbUrunler: { u1: { kategori: 'elle', oranBp: 1200, desi: 3, kdv: 20, maliyet: 100000, paketleme: 6000 } } });
  const t = bul(T.ozTanilama(girdi({ finans: f, ayar })), 'kdv-celiski');
  assert.equal(t.kesinlik, 'inceleme');
  assert.match(t.aciklama, /kendiliğinden değiştirilmez/);
  const gv = bul(T.ozTanilama(girdi()), 'gelir-vergisi');
  assert.ok(gv, '07.12.2026: 2027 dilimleri yok, 25 gün kaldı');
  assert.equal(gv.ton, 'gri');
  assert.match(gv.aciklama, /2026 tarifesi 2027 için resmî kabul edilmez/);
});

await test('OPT06-SLA-01', 'Kargo SLA: pazaryeri son kargoya < 4 saat ya da geçti → acil; web aynı gün sözü kesime < 2 saat kala acil', async () => {
  assert.equal(T.pazaryeriKargoAcil(SIMDI + 3 * 3_600_000, SIMDI), true);
  assert.equal(T.pazaryeriKargoAcil(SIMDI - 60_000, SIMDI), true);
  assert.equal(T.pazaryeriKargoAcil(SIMDI + 5 * 3_600_000, SIMDI), false);
  assert.equal(T.pazaryeriKargoAcil(NaN, SIMDI), false);
  const s = webSiparis('AL-9', '2026-12-07T09:00:00+03:00');
  assert.equal(T.webKargoAcil(s, 14, Date.parse('2026-12-07T12:30:00+03:00')), true, '12:30, kesim 14:00');
  assert.equal(T.webKargoAcil(s, 14, Date.parse('2026-12-07T11:30:00+03:00')), false, 'kesime 2,5 saat var');
  assert.equal(T.webKargoAcil(s, 14, Date.parse('2026-12-07T15:00:00+03:00')), true, 'kesim geçti, hâlâ kargolanmadı');
  assert.equal(T.webKargoAcil(webSiparis('AL-10', '2026-12-07T14:30:00+03:00'), 14, Date.parse('2026-12-07T15:00:00+03:00')), false, 'kesimden sonra ödendi: yarına');
  assert.equal(T.webKargoAcil({ ...s, durum: 'kargoda' }, 14, Date.parse('2026-12-07T12:30:00+03:00')), false);
  assert.equal(T.webKargoAcil(webSiparis('AL-11', '2026-12-05T09:00:00+03:00'), 14, Date.parse('2026-12-05T13:00:00+03:00')), false, 'cumartesi');
});

await test('OPT06-SIRA-01', 'Öncelik sırası: kargo → süreli fatura/iade → stok → red → finans → zarar → eksik → diğer; aynı grupta kırmızı önce', async () => {
  const l = [
    { ad: 'diğer', grup: 'diger', ton: 'kirmizi' }, { ad: 'eksik', grup: 'eksik', ton: 'turuncu' }, { ad: 'zarar', grup: 'zarar', ton: 'kirmizi' },
    { ad: 'finans', grup: 'finans', ton: 'turuncu' }, { ad: 'red', grup: 'red', ton: 'kirmizi' }, { ad: 'stok', grup: 'stok', ton: 'kirmizi' },
    { ad: 'sureli-turuncu', grup: 'sureli', ton: 'turuncu' }, { ad: 'sureli-kirmizi', grup: 'sureli', ton: 'kirmizi' }, { ad: 'kargo', grup: 'kargo', ton: 'turuncu' },
  ];
  assert.deepEqual(l.sort((a, b) => PI.isSirasi(a) - PI.isSirasi(b)).map((x) => x.ad),
    ['kargo', 'sureli-kirmizi', 'sureli-turuncu', 'stok', 'red', 'finans', 'zarar', 'eksik', 'diğer']);
});

await test('OPT06-TEKIL-01', 'Tekilleştirme: HB yükleme satırı ayrı değil, süre satırı yalnız taslağı olmayanlar için; ay satışı ikinci kartta yok', async () => {
  const k = fs.readFileSync(path.join(KOK, 'src/lib/panelIsleri.ts'), 'utf8');
  assert.ok(!k.includes("{ ad: 'Hepsiburada’ya yüklenecek faturalar'"), 'HB yükleme ayrı görev olmamalı');
  assert.ok(k.includes('Fatura süresi dolmak üzere (taslağı henüz yok)'));
  assert.ok(!/\{ ad: 'Tükenen ürün/.test(k) && !/\{ ad: `Azalan stok/.test(k.replace(": `Azalan stok", '')), 'tükenen/azalan tek satır');
  const sayfa = fs.readFileSync(path.join(KOK, 'src/pages/yonetim/index.astro'), 'utf8');
  assert.ok(!sayfa.includes('<PIkon ad="grafik" /> Bu ay satış</h2>'), 'yan sütunda ikinci "Bu ay satış" kartı olmamalı');
});

await test('STAB01-TANI-01', 'Komisyon değişimi İş Merkezi’nde otomatik bildirilir; onaylanınca veya fiyat güncellenince kapanır', async () => {
  const ayar = P.bosAyarlar();
  ayar.kanallar.trendyol.urunler.u1 = {
    kod: 'TY-1', satista: true, fiyatTakip: false, ozelFiyat: 2100,
    komisyonBp: 1610, komisyonOncekiBp: 440, komisyonDegisim: '2026-12-06T08:01:13.805Z',
  };
  const l1 = T.ozTanilama(girdi({ ayar }));
  const uyari = bul(l1, 'komisyon-degisti');
  assert.ok(uyari, 'komisyon değişimi bildirimi üretilmeli');
  assert.equal(uyari.sayi, 1);
  assert.match(uyari.aciklama, /4,4.*16,1/);
  assert.equal(uyari.url, '/yonetim/fiyatlar?durum=komisyon');

  // Arka plan kanalFiyatiniYaz fiyatTarih'i ilerletse bile kullanıcı onaylamadan uyarı kaybolmaz (canlı 07.12 regresyon koruması)
  ayar.kanallar.trendyol.urunler.u1.fiyatTarih = '2026-12-07T05:21:04.684Z';
  assert.equal(bul(T.ozTanilama(girdi({ ayar })), 'komisyon-degisti')?.sayi, 1);

  // Kullanıcı Fiyatlandırma'da fiyatı kaydedince veya "Komisyon değişimlerini inceledim" deyince komisyonGoruldu yazılır ve uyarı kapanır
  ayar.kanallar.trendyol.urunler.u1.komisyonGoruldu = '2026-12-06T08:01:13.805Z';
  assert.equal(bul(T.ozTanilama(girdi({ ayar })), 'komisyon-degisti'), undefined);
});

await test('STAB01-TANI-02', 'Zararına satılan ürünlerle yalnız hedef kârın (%10) altında kalan ürünler ayrıdır; maliyetsiz ürün ikisine de girmez', async () => {
  const uZarar = urun('zarar', { fiyat: 1800 });
  const uHedefAlti = urun('hedefAlti', { fiyat: 2050 });
  const uMaliyetsiz = urun('maliyetsiz', { fiyat: 500 });
  const f = finansYap({
    hbUrunler: {
      zarar: { kategori: 'elle', oranBp: 1200, desi: 3, kdv: 20, maliyet: 150000, paketleme: 6000 },
      hedefAlti: { kategori: 'elle', oranBp: 1200, desi: 3, kdv: 20, maliyet: 150000, paketleme: 6000 },
      maliyetsiz: { kategori: 'elle', oranBp: 1200, desi: 3, kdv: 20 },
    },
  });
  const l = T.ozTanilama(girdi({ urunler: [uZarar, uHedefAlti, uMaliyetsiz], finans: f }));
  const z = bul(l, 'fiyat-zarar');
  const h = bul(l, 'fiyat-hedef-alti');
  assert.ok(z, 'zarardaki ürün ayrı görev');
  assert.ok(h, 'hedef kâr altındaki ürün ayrı görev');
  assert.equal(z.ton, 'kirmizi');
  assert.equal(h.ton, 'turuncu');
  assert.equal(z.sayi, 1);
  assert.equal(h.sayi, 1);
  assert.match(z.aciklama, /zarar/);
  assert.ok(!z.aciklama.includes('hedefAlti') && !z.aciklama.includes('maliyetsiz'));
  assert.match(h.aciklama, /hedefAlti/);
  assert.ok(!h.aciklama.includes('zarar') && !h.aciklama.includes('maliyetsiz'));
});

await test('QA06-ISM-01', 'Faturası kayıtlı siparişin GİB’de açık taslağı → XML alma işi (turuncu, imzasız kalan silinir); iptal faturada ve taslaksız/silinmişte yok', async () => {
  const f = finansYap();
  const fat = (kayit, ek = {}) => ({ id: crypto.randomUUID(), kanal: 'hepsiburada', kayit, siparisNo: kayit.split('-')[1], no: 'HB-555', tarih: '2026-12-07', alici: 'X', matrah: 100, kdv: 20, toplam: 120, ...ek });
  const tas = (anahtar, durum) => ({ anahtar, duzeltme: {}, iz: [], gib: { durum, tarih: '2026-12-07T07:42:00.000Z', ozet: 'a'.repeat(64), belgeNo: 'GIB2026000000079' } });
  f.faturalar = [fat('hepsiburada-1'), fat('hepsiburada-2', { iptal: true })];
  f.faturaTaslaklari = [tas('hepsiburada:hepsiburada-1', 'taslak'), tas('hepsiburada:hepsiburada-2', 'taslak'), tas('hepsiburada:hepsiburada-3', 'taslak')];
  const once = JSON.stringify(f);
  const t = bul(T.ozTanilama(girdi({ finans: f })), 'gib-taslak-faturali');
  assert.equal(t.sayi, 1); assert.equal(t.ton, 'turuncu'); assert.match(t.aciklama, /GIB2026000000079/); assert.match(t.aciklama, /Aralığı ZIP indir/);
  assert.equal(JSON.stringify(f), once, 'kural veriyi değiştirmemeli');
  f.faturaTaslaklari[0].gib.durum = 'silindi';
  assert.equal(bul(T.ozTanilama(girdi({ finans: f })), 'gib-taslak-faturali'), undefined);
});

await test('QA06-ISM-02', 'GİB aktarımı 2 saatten uzun "gönderiliyor" → askıda uyarısı; 1 saatlik ve faturası olan sayılmaz', async () => {
  const f = finansYap();
  const tas = (anahtar, saatOnce) => ({ anahtar, duzeltme: {}, iz: [], gib: { durum: 'gonderiliyor', tarih: new Date(SIMDI - saatOnce * 3600_000).toISOString(), ozet: 'a'.repeat(64) } });
  f.faturaTaslaklari = [tas('web:AL-1', 3), tas('web:AL-2', 1), tas('web:AL-3', 50)];
  f.faturalar = [{ id: crypto.randomUUID(), kanal: 'web', kayit: 'AL-3', siparisNo: 'AL-3', no: 'GIB2026000000001', tarih: '2026-12-05', alici: 'X', matrah: 100, kdv: 20, toplam: 120 }];
  const l = T.ozTanilama(girdi({ finans: f }));
  assert.equal(bul(l, 'gib-askida').sayi, 1);
  assert.match(bul(l, 'gib-askida').aciklama, /AL-1/);
  assert.equal(bul(l, 'gib-taslak-faturali').sayi, 1, 'faturalı olan mükerrer uyarısına düşer');
});

await test('QA06-ISM-03', 'PayTR oranı kayıtlı değilse görev çıkar, girilince kalkar; kurallar formu "%2,89" yazımını kabul eder', async () => {
  const f = finansYap(); f.onMuhasebe.posOranBp = undefined;
  const t = bul(T.ozTanilama(girdi({ finans: f })), 'paytr-oran-eksik');
  assert.equal(t.sayi, 1); assert.equal(t.url, '/yonetim/fiyatlar/kurallar#kesintiler');
  f.onMuhasebe.posOranBp = 289;
  assert.equal(bul(T.ozTanilama(girdi({ finans: f })), 'paytr-oran-eksik'), undefined);
  const kaynak = fs.readFileSync(path.join(KOK, 'src/pages/yonetim/fiyatlar/kurallar.astro'), 'utf8');
  const satir = kaynak.match(/const oranHam = (.+?);/)[1];
  const metin = (_f, _a) => '%2,89 ';
  const oran = Number(eval(satir.replace('metin(f, ', 'metin(null, ')));
  assert.equal(Math.round(oran * 100), 289);
});

await bitir('opt06-is-merkezi');
