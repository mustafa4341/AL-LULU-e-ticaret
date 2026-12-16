/**
 * Panel UX yol haritası kabul testleri (14.12.2026) — ölçütler output/panel-ux-2026-12-14/UYGULAMA-YOL-HARITASI.md ile aynıdır.
 * Kârdan kaynağa iniş, banka eşleşmesi, fatura aşaması, indirim denetimi, toplu işlem, otomasyon işleri ve Buybox geçmişi.
 * Dış ağa çıkmaz, kayıt yazmaz. Çalıştırma: node tests/opt/panel-ux-kabul.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, yukle, assert, KOK } from '../qa04/_ortam.mjs';

const KK = await yukle('/src/lib/karKaynagi.ts');
const D = await yukle('/src/lib/satisDefteri.ts');
const BE = await yukle('/src/lib/bankaEslesme.ts');
const FA = await yukle('/src/lib/faturaAsama.ts');
const ID = await yukle('/src/lib/indirimDenetimi.ts');
const KT = await yukle('/src/lib/katalog.ts');
const OM = await yukle('/src/lib/otomasyonMerkezi.ts');
const BG = await yukle('/src/lib/buyboxGecmisi.ts');
const SO = await yukle('/src/lib/siparisOlaylari.ts');
const PY = await yukle('/src/lib/pazaryeri.ts');
const oku = (d) => fs.readFileSync(path.join(KOK, d), 'utf8');

/* ───────── Kârdan kaynağa iniş: detay toplamı + dağıtım farkı = özet ───────── */
const satir = (i, ek = {}) => ({
  anahtar: 's' + i, tur: 'satis', kanal: i % 2 ? 'trendyol' : 'hepsiburada', siparisNo: 'S' + i, gun: '2026-12-0' + (1 + (i % 8)), zamanMs: 0, urunAdi: 'Ürün ' + i, adet: 1,
  birimSatisFiyati: 119_999, urunSatisTutari: 119_999, kargoTahsilati: 0, musteriOdedigi: 119_999 + i, saticiIndirimi: 0, kanalIndirimi: 0, saticiGeliri: 119_999 + i, kdvOrani: 20,
  kdvHaricGelir: 99_999 + i, maliyet: 50_003 + i, maliyetKaynagi: 'kayit', komisyon: 17_333 + i * 7, kargo: 9_801 + i * 3, hizmet: 1_319, paketleme: 1_200, paketlemeKdvHaric: 1_000,
  kesintiKdvHaric: Math.round((17_333 + i * 7 + 9_801 + i * 3 + 1_319) / 1.2) + 1_000, stopaj: 900, durum: 'kesin', ...ek,
});
const doldur = (s) => s.netKar === null ? { ...s, netKar: undefined } : { ...s, netKar: s.kdvHaricGelir - s.maliyet - s.kesintiKdvHaric };
const DEFTER = [
  ...Array.from({ length: 7 }, (_, i) => doldur(satir(i))),
  doldur(satir(8, { durum: 'tahmini' })),
  { ...satir(9, { maliyet: undefined, maliyetKaynagi: 'eksik', durum: 'eksik' }), netKar: undefined },
  doldur(satir(2, { anahtar: 's2:iade', tur: 'iade', adet: -1, musteriOdedigi: -120_001, kdvHaricGelir: -100_001, maliyet: -50_005, komisyon: -17_347, kargo: -9_807, hizmet: -1_319, paketlemeKdvHaric: -1_000, kesintiKdvHaric: -24_728 })),
];
const gider = (id, kategori, tutar, kdv) => ({ id, tarih: '2026-12-05', tutar, kdv, not: id, kategori, olusturma: '' });
const GIDER = [gider('g1', 'reklam', 120_000, 20_000), gider('g2', 'diger', 33_333), gider('g3', 'kargo', 45_000), gider('g4', 'reklam-bakiye', 500_000)];
const OZET = D.faaliyetOzeti(DEFTER, GIDER, '2026-12-01', '2026-12-31', 7_777);

await test('UX-01', 'Her kaynak türünde kayıt toplamı + dağıtım farkı özet tutara kuruşu kuruşuna eşit', () => {
  const beklenen = {
    satis: OZET.musteriOdedigi, gelir: OZET.kdvHaricGelir, maliyet: OZET.karliMaliyet, kesinti: OZET.karliKesinti, komisyon: OZET.karliKomisyon, kargo: OZET.karliKargo, hizmet: OZET.karliHizmet,
    paketleme: OZET.karliPaketleme, hizmetpaket: OZET.karliHizmet + OZET.karliPaketleme, maliyetkesinti: OZET.karliMaliyet + OZET.karliKesinti, urunkari: OZET.netKar, eksik: OZET.eksikGelir, gider: OZET.faaliyetGideri, netkar: OZET.faaliyetKari,
  };
  assert.deepEqual(Object.keys(beklenen).sort(), Object.keys(KK.KAYNAK_TURLERI).sort(), 'bütün türler sınanır');
  for (const [tur, tutar] of Object.entries(beklenen)) {
    const k = KK.karKaynagi(tur, { defter: DEFTER, ozet: OZET, giderler: GIDER });
    assert.equal(k.toplam, tutar, tur);
    assert.equal(k.satirlar.reduce((t, x) => t + x.tutar, 0), k.satirToplami, tur);
    assert.equal(k.satirToplami + k.yuvarlama, tutar, tur + ' dengesi');
    if (!['komisyon', 'kargo', 'hizmet', 'hizmetpaket'].includes(tur)) assert.equal(k.yuvarlama, 0, tur + ' dağıtım farkı olmamalı');
  }
});
await test('UX-02', 'Maliyeti eksik satış kâra girmez, nedeniyle "hesaba girmeyen" listesinde görünür; ürün alım gideri ikinci kez düşülmez', () => {
  const k = KK.karKaynagi('urunkari', { defter: DEFTER, ozet: OZET, giderler: GIDER });
  assert.ok(!k.satirlar.some((x) => x.anahtar === 's9'));
  assert.deepEqual(k.haric.map((x) => [x.anahtar, x.neden]), [['s9', 'Satış günündeki alış maliyeti girilmemiş']]);
  const g = KK.karKaynagi('gider', { defter: DEFTER, ozet: OZET, giderler: GIDER });
  assert.equal(g.satirlar.find((x) => x.anahtar === 'gider:g1').tutar, 100_000, 'KDV hariç');
  assert.deepEqual(g.haric.map((x) => x.anahtar).sort(), ['gider:g3', 'gider:g4']);
  assert.ok(g.satirlar.some((x) => x.anahtar === 'ty-disi' && x.tutar === 7_777));
});

/* ───────── Hakediş ↔ banka ───────── */
const odeme = (kimlik, tutar, tarih = '2026-12-08', kanal = 'hepsiburada') => ({ kanal, tarih, tutar, kimlik });
const banka = (id, tutar, tarih, referans, kanal = 'hepsiburada') => ({ id, kanal, tarih, tutar, referans, aciklama: '', kaynak: 'elle', olusturma: '' });
await test('UX-03', 'Kısmi ödeme: 1.550 beklenen, 1.000 + 500 gelen → 50 açık kalır; ikinci ödeme gelince kapanır', () => {
  const b = [odeme('ODM-77001', 155_000)];
  const iki = [banka('1', 100_000, '2026-12-09', 'EFT ODM77001'), banka('2', 50_000, '2026-12-10', 'odm 77001')];
  const [x] = BE.odemeEslesmeleri(b, iki).satirlar;
  assert.deepEqual([x.durum, x.gelen, x.kalan], ['kismi', 150_000, 5_000]);
  const [y] = BE.odemeEslesmeleri(b, [...iki, banka('3', 5_000, '2027-01-04', 'ODM-77001')]).satirlar;
  assert.deepEqual([y.durum, y.kalan], ['eslesti', 0]);
});
await test('UX-03B', 'İç içe referanslarda sıra sonucu değiştirmez, ortak dekont iki bildirimi kapatmaz', () => {
  const a = odeme('ODM10001', 10_000), b = odeme('ODM100010', 10_000);
  const h = banka('1', 10_000, '2026-12-10', 'EFT ODM100010');
  for (const d of [[a, b], [b, a]]) {
    const r = BE.odemeEslesmeleri(d, [h]).satirlar;
    assert.equal(r.find(x => x.kimlik === a.kimlik).gelen, 0);
    assert.equal(r.find(x => x.kimlik === b.kimlik).durum, 'eslesti');
    const k = BE.odemeEslesmeleri(d, [{ ...h, aciklama: 'ODM10001' }]).satirlar;
    assert.ok(k.every(x => x.durum === 'coklu' && x.gelen === 0 && x.adaylar.length === 1));
  }
  for (const referans of ['XODM10001', 'ODM10001-2', 'ODM100010']) {
    assert.equal(BE.odemeEslesmeleri([a], [{...h, referans}]).satirlar[0].gelen, 0);
  }
});
await test('UX-04', 'Yalnız tutar eşitse kapanmaz: aday olur, kalan tutar açık durur; iki olasılıkta seçim yapılmaz; hareket iki bildirime sayılmaz', () => {
  const [a] = BE.odemeEslesmeleri([odeme('ODM88001', 90_000)], [banka('1', 90_000, '2026-12-10')]).satirlar;
  assert.deepEqual([a.durum, a.gelen, a.kalan], ['aday', 0, 90_000]);
  const [c] = BE.odemeEslesmeleri([odeme('ODM88001', 90_000)], [banka('1', 90_000, '2026-12-10'), banka('2', 90_000, '2026-12-11')]).satirlar;
  assert.equal(c.durum, 'coklu');
  const r = BE.odemeEslesmeleri([odeme('ODM88001', 90_000), odeme('ODM88002', 90_000, '2026-12-09')], [banka('1', 90_000, '2026-12-10')]);
  assert.deepEqual(r.satirlar.map((x) => x.durum).sort(), ['coklu', 'coklu']);
  const uzak = BE.odemeEslesmeleri([odeme('ODM88001', 90_000)], [banka('1', 90_000, '2026-12-30'), banka('2', 90_000, '2026-12-09', '', 'trendyol')]);
  assert.equal(uzak.satirlar[0].durum, 'bekliyor');
  assert.equal(uzak.sahipsiz.length, 2);
});

/* ───────── Fatura aşaması ───────── */
const fatura = (iletim, ek = {}) => ({ kanal: 'trendyol', iptal: false, iletim, belge: { imzali: true }, ...ek });
await test('UX-05', 'Kanalın kabulü "doğrulandı" sayılmaz; belirsiz sonuç yeniden gönderilecek gibi gösterilmez', () => {
  assert.equal(FA.faturaAsamasi(fatura({ durum: 'gonderildi', sonuc: 'kabul' })).ad, 'İletildi, kontrol bekliyor');
  assert.equal(FA.faturaAsamasi(fatura({ durum: 'gonderildi', sonuc: 'kanal' })).ad, 'Doğrulandı');
  assert.match(FA.faturaAsamasi(fatura({ durum: 'hata', sonuc: 'inceleme' })).aciklama, /Yeniden göndermeden önce/);
  assert.equal(FA.faturaAsamasi(fatura({ durum: 'hata', sonuc: 'gecici' })).kod, 'deneme');
  assert.equal(FA.faturaAsamasi(fatura({ durum: 'bekliyor' }, { belge: undefined })).kod, 'arsiv');
  assert.equal(FA.faturaAsamasi(fatura({ durum: 'gonderildi', sonuc: 'kabul' }, { kanal: 'web' })).kod, 'eposta');
  assert.equal(FA.faturaAsamasi(fatura({ durum: 'gonderildi', sonuc: 'kanal' }, { iptal: true })).kod, 'iptal');
});

/* ───────── İndirim referansı ───────── */
const urun = (oncekiFiyat, gecmis) => ({ fiyat: 900, kampanya: { baslangic: '2026-12-10T00:00:00Z', ...(oncekiFiyat ? { oncekiFiyat } : {}) }, fiyatGecmisi: gecmis });
const kayit = (fiyat, tarih, dogrulandi = true) => ({ fiyat, tarih, dogrulandi });
await test('UX-06', 'Eksik geçmişte ve kayıttan yüksek elle fiyatta indirim iddiası incelemeye gider', () => {
  const tam = [kayit(1_100, '2026-11-01T00:00:00Z'), kayit(1_000, '2026-12-05T00:00:00Z')];
  assert.deepEqual([ID.indirimDenetimi(urun(1_400, [])).durum, ID.indirimDenetimi(urun(1_400, [])).gosterilen], ['incele', undefined]);
  assert.deepEqual([ID.indirimDenetimi(urun(1_400, tam)).durum, ID.indirimDenetimi(urun(1_400, tam)).kayitli, ID.indirimDenetimi(urun(1_400, tam)).gosterilen], ['incele', 1_000, 1_000]);
  assert.equal(ID.indirimDenetimi(urun(1_000, tam)).durum, 'uygun');
  assert.deepEqual([ID.indirimDenetimi(urun(0, tam)).durum, ID.indirimDenetimi(urun(0, tam)).gosterilen], ['uygun', 1_000]);
  assert.equal(ID.indirimDenetimi(urun(0, [])).durum, 'gosterilmiyor');
  assert.equal(ID.indirimDenetimi({ fiyat: 1, fiyatGecmisi: [] }), undefined);
});
await test('UX-06B', 'Vitrin: elle girilen eski fiyat kayıt olmadan görünmez, kaydı aşamaz; yüzde ve kampanya etiketi de kaybolur', () => {
  const tam = [kayit(1_100, '2026-11-01T00:00:00Z'), kayit(1_000, '2026-12-05T00:00:00Z')];
  const bilgi = (elle, gecmis) => { const u = urun(elle, gecmis); u.kampanya.etiket = 'Özel Fiyat'; return KT.Katalog.prototype.fiyatBilgisi.call({ site: { indirimReferansGun: 30 }, firsatAktif: () => false }, u, Date.parse('2026-12-14T00:00:00Z')); };
  const oz = (b) => [b.onceki, b.yuzde, b.etiket];
  assert.deepEqual(oz(bilgi(1_400, [])), [undefined, undefined, undefined]);                                   // hiç kayıt yok
  assert.deepEqual(oz(bilgi(1_400, [kayit(1_400, '2026-12-08T00:00:00Z')])), [undefined, undefined, undefined]); // yalnız 2 gündür satışta
  assert.deepEqual(oz(bilgi(1_400, [...tam, kayit(1_000, '2026-12-06T00:00:00Z', false)])), [undefined, undefined, undefined]); // doğrulanmamış kayıt geçmişi sıfırlar
  assert.deepEqual(oz(bilgi(1_400, tam)), [1_000, 10, 'Özel Fiyat']);                                        // kayıttan yüksek → kayıtlı en düşük
  assert.deepEqual(oz(bilgi(950, tam)), [1_000, 10, 'Özel Fiyat']); // elle düşük de olsa gerçek kayıt
  assert.equal(ID.indirimDenetimi(urun(950, tam)).durum, 'incele');
  assert.deepEqual(oz(bilgi(0, tam)), [1_000, 10, 'Özel Fiyat']);                                            // elle giriş yok
  assert.equal(oz(bilgi(1_400, [kayit(900, '2026-11-01T00:00:00Z')]))[0], undefined);                          // kayıt satış fiyatıyla aynı → indirim yok
});

/* ───────── Toplu işlem ───────── */
await test('UX-07', 'Toplu Excel: zarar kilidi atlamaları sonuçtan silinmez; değişen satır üstüne yazılmaz; yalnız atlananlar indirilebilir', () => {
  const s = oku('src/pages/yonetim/urunler/toplu.astro');
  assert.ok(!/atlanan\.length = 0/.test(s), 'ortak liste sıfırlanmaz');
  assert.match(s, /const atlanan = \[\.\.\.kilitli, \.\.\.degisen, \.\.\.kanalAtlanan\]/);
  assert.match(s, /u\.fiyat !== d\.fiyat\.eski/);
  assert.match(oku('src/pages/yonetim/urunler/toplu-indir.ts'), /secili\.has\(u\.id\)/);
});

/* ───────── Paketleme ───────── */
await test('UX-13', 'Barkodla paketleme: tamamlanmış pakette fazla veya yanlış ürün uyarısı "tüm ürünler doğru" ile ezilmez', () => {
  const s = oku('src/pages/yonetim/siparisler/hazirlik/paketle.astro');
  assert.match(s, /if \(tamam && !hata\)/);
  assert.equal((s.match(/ciz\((undefined|adaylar\[0\]!\.i), true\)/g) ?? []).length, 2);
  assert.ok(!/\bprompt\(/.test(s), 'tarayıcı penceresi yok');
});

/* ───────── Kampanya ve set ───────── */
await test('UX-14', 'Kampanya kâr provası kaydetmez: prova alanı gizli eylem=kaydet alanının önüne geçer, kayıt yalnız "kaydet"te', () => {
  const s = oku('src/pages/yonetim/fiyatlar/kampanyalar.astro');
  assert.match(s, /metin\(f, 'prova'\) === '1' \? 'prova' : metin\(f, 'eylem'\)/);
  assert.match(s, /if \(eylem === 'kaydet'\) \{\s*await kampanyaKaydet\(kayit\)/);
  assert.match(s, /name="prova" value="1"/);
  assert.match(s, /Hesaplanamaz/);
});
await test('UX-15', 'Oluşturulabilecek set: siparişe ayrılan adet bir kez düşülür, ortak parça kullanan setler bildirilir', () => {
  const s = oku('src/pages/yonetim/setler.astro');
  assert.match(s, /Math\.floor\(serbestStok\(u\) \/ kalem\.adet\)/);
  assert.match(s, /data-ortak=\{JSON\.stringify\(ortakSetler\(u\.id\)\)\}/);
});

/* ───────── Otomasyon Merkezi ───────── */
const SIMDI = Date.parse('2026-12-14T12:00:00Z');
const veri = (degistir = () => {}, d = {}) => {
  const ayar = PY.bosAyarlar(); degistir(ayar);
  return { ayar, urunler: [{ id: 'u1', marka: 'M', kisaAd: 'Ürün' }], durum: (k) => ({ k: ayar.kanallar[k], apiHazir: true, bulutBagli: false, gecikti: false, stokHata: undefined, bildirimler: [], ...d }) };
};
const kural = (v, id, ek = {}) => OM.otomasyonKurallari({ v, zamanlayici: true, stokYazma: true, epostaAcik: true, simdi: SIMDI, ...ek }).find((x) => x.id === id);
await test('UX-08', 'İzin, erişim ve kanıt ayrı: ayarın açık olması "çalışıyor" demek değildir', () => {
  assert.equal(kural(veri(), 'hakedis').durum, 'kanitsiz');
  assert.equal(kural(veri((a) => { a.otomasyon.sonGunluk = '2026-12-14'; }), 'hakedis').durum, 'calisiyor');
  assert.equal(kural(veri((a) => { a.otomasyon.sonGunluk = '2026-12-01'; }), 'hakedis').durum, 'gecikti');
  assert.equal(kural(veri(), 'hakedis', { zamanlayici: false }).durum, 'engelli');
  assert.equal(kural(veri(() => {}, { apiHazir: false }), 'siparis').durum, 'engelli');
  assert.equal(kural(veri((a) => { a.otomasyon.gunlukIsler = false; }), 'hakedis').durum, 'kapali');
  assert.equal(kural(veri(), 'fatura').durum, 'kapali', 'otomatik fatura iletimi varsayılan kapalı');
  assert.equal(kural(veri(), 'fiyat').durum, 'kapali', 'takibi açık ürün yoksa fiyat otomasyonu çalışmaz');
});
await test('UX-09', 'Atlanan, bekleyen ve hatalı işler ayrı; hata önce; belirsiz sonuçta yeniden gönderme önerilmez', () => {
  const v = veri((a) => {
    a.kanallar.trendyol.urunler.u1 = { kod: '1', satista: true, fiyatHata: 'Fiyat reddedildi', fiyatTarih: '2026-12-14T08:00:00Z' };
    a.kanallar.hepsiburada.bekleyenStok = { id: 'x', tarih: '2026-12-14T06:00:00Z', kalemler: [{}, {}] };
  });
  const f = (id, iletim, ek = {}) => ({ id, kayit: id, no: id, olusturma: '2026-12-14T05:00:00Z', ...fatura(iletim), ...ek });
  const l = OM.otomasyonIsleri({ v, simdi: SIMDI, faturalar: [
    f('f1', { durum: 'bekliyor' }), f('f2', { durum: 'gonderildi', sonuc: 'kanal', tarih: '2026-12-14T09:00:00Z' }), f('f3', { durum: 'hata', sonuc: 'gecici', denemeSayisi: 2, tarih: '2026-12-14T10:00:00Z' }), f('f4', { durum: 'bekliyor' }, { iptal: true }),
  ] });
  assert.deepEqual(l.map((x) => [x.surec, x.durum]), [['fiyat', 'kalici-hata'], ['stok', 'belirsiz'], ['fatura', 'gecici-hata'], ['fatura', 'atlandi'], ['fatura', 'basarili']]);
  assert.match(l[1].neden, /Yeniden göndermeden/);
  assert.match(l[3].neden, /otomatik iletim kapalı/);
});

/* ───────── Buybox ───────── */
await test('UX-10', 'Buybox geçmişi: günde tek kayıt, sıralı, 120 günle sınırlı; okunmayan alan uydurulmaz', () => {
  const g = (fiyat) => ({ sira: 2, fiyatlar: fiyat ? [fiyat] : [], tarih: '' });
  let x = BG.gecmiseEkle({}, 'trendyol', [['u1', { goruntu: g(100), biz: 120 }]], '2026-12-02');
  x = BG.gecmiseEkle(x, 'trendyol', [['u1', { goruntu: g(99), biz: 120 }]], '2026-12-01');
  x = BG.gecmiseEkle(x, 'trendyol', [['u1', { goruntu: g(98), biz: 119 }]], '2026-12-02');
  assert.deepEqual(x['trendyol:u1'], [{ g: '2026-12-01', sira: 2, lider: 99, biz: 120 }, { g: '2026-12-02', sira: 2, lider: 98, biz: 119 }]);
  assert.deepEqual(BG.gecmiseEkle({}, 'hepsiburada', [['u2', { goruntu: g(0) }]], '2026-12-02')['hepsiburada:u2'], [{ g: '2026-12-02', sira: 2 }]);
  let uzun = {};
  for (let i = 0; i < 130; i++) uzun = BG.gecmiseEkle(uzun, 'trendyol', [['u1', { goruntu: g(i + 1) }]], new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
  assert.equal(uzun['trendyol:u1'].length, BG.GECMIS_GUN);
});
await test('UX-11', 'Eski okumada ve eksik maliyette fiyat önerisi kapalı; Buybox ve Pazar ekranı fiyat göndermez', () => {
  const b = oku('src/pages/yonetim/fiyatlar/buybox.astro');
  assert.match(b, /oneri: !eski && maliyetVar \? oneri : undefined/);
  for (const d of ['src/pages/yonetim/fiyatlar/buybox.astro', 'src/pages/yonetim/fiyatlar/pazar.astro', 'src/lib/buyboxGecmisi.ts', 'src/lib/otomasyonMerkezi.ts', 'src/pages/yonetim/kanallar/otomasyon.astro']) {
    assert.ok(!/tyFiyatGonder|hbFiyatGonder|FiyatStokGonder|kanalFiyatGonder|pazaryeriFiyatlariEsitle/.test(oku(d)), d);
  }
  for (const d of ['src/pages/yonetim/fiyatlar/pazar.astro', 'src/pages/yonetim/kanallar/otomasyon.astro', 'src/pages/yonetim/finans/kaynak.astro']) assert.ok(!/method="post"|request\.method/i.test(oku(d)), d + ' yalnız okur');
});

/* ───────── Birleşik sipariş geçmişi ───────── */
await test('UX-12', 'Sipariş geçmişi: olaylar en yeni önce, tarihi olmayan kayda tarih uydurulmaz, kaynak yazılır', () => {
  const l = SO.siparisOlaylari({
    kaynak: 'Trendyol', urunAdi: () => 'Tava', faturaAdresi: '/f', durumlar: [{ tarih: '2026-12-01T10:00:00Z', baslik: 'Yeni' }, { tarih: '', baslik: 'Tarihsiz' }],
    stok: [{ tarih: '2026-12-01T10:01:00Z', urunId: 'u', onceki: 5, sonraki: 4, sebep: 'satış', yapan: 'panel' }],
    faturalar: [{ id: 'f', no: 'GIB1', tarih: '2026-12-02', olusturma: '2026-12-02T09:00:00Z', duzeltmeler: [], iadeIslemleri: [], ...fatura({ durum: 'hata', sonuc: 'kalici', tarih: '2026-12-02T09:05:00Z', mesaj: 'Ret' }) }],
    iadeler: [{ ad: 'Tava', kayitlar: [{ tarih: '2026-12-05T09:00:00Z', adet: 1, karar: 'hasarli', paraDurumu: 'bekliyor' }] }],
  });
  assert.deepEqual(l.map((x) => x.tur), ['iade', 'belge', 'belge', 'stok', 'durum', 'durum']);
  assert.equal(l.at(-1).baslik, 'Tarihsiz');
  assert.ok(l[1].sorun);
  assert.match(l[0].ayrinti, /Hasarlı, stoğa eklenmedi/);
  assert.match(l[3].ayrinti, /−1 adet/);
});

await bitir('panel-ux-kabul');
