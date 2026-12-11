/**
 * OPT-02 / P1-2 — Güvenli otomasyon (07.12.2026): anlık stok gönderimi (5 dk zamanlayıcı yedek), doğrulanmış faturanın otomatik
 * iletimi, bugün gidecekleri tek dokunuşla seçme, barkodla paketlemenin teslim işaretlememesi, tedarikçi kodu hafızası,
 * kotalı günlük komisyon/kargo faturası kontrolü ve desinin kendiliğinden değişmemesi.
 * Dış ağa çıkmaz (ağ kalkanı), canlı veriye dokunmaz (geçici yerel kayıt). Çalıştırma: node tests/opt/otomasyon-guvenli.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, yukle, assert, KOK, disIstekler } from '../qa04/_ortam.mjs';

const FI = await yukle('/src/lib/faturaIlet.ts');
const F = await yukle('/src/lib/finans.ts');
const FD = await yukle('/src/lib/finansDepo.ts');
const OM = await yukle('/src/lib/onMuhasebe.ts');
const oku = (d) => fs.readFileSync(path.join(KOK, d), 'utf8');
const SIMDI = Date.parse('2026-12-07T12:00:00+03:00');

const fatura = (ek = {}) => ({
  id: crypto.randomUUID(), kanal: 'trendyol', kayit: 'trendyol-1', siparisNo: '1', no: 'GIB2026000000001', tarih: '2026-12-06', alici: 'X',
  matrah: 1000, kdv: 200, toplam: 1200, ek: { ad: 'f.pdf', tur: 'application/pdf', boyut: 10 }, iletim: { durum: 'bekliyor' }, iptal: false,
  olusturma: '2026-12-06T10:00:00Z', iadeIslemleri: [], duzeltmeler: [], ...ek,
});

await test('OPT02-FATURA-01', 'Otomatik iletim yalnız GİB XML’i doğrulanmış ya da kullanıcının iletmek istediği faturada; elle girilmiş doğrulanmamış fatura gönderilmez', async () => {
  const dogrulanmis = { belge: { imzali: true, dogrulama: 'tam', xmlBoyut: 10 } };
  assert.equal(FI.otomatikIletilebilir(fatura(), false, SIMDI), false, 'doğrulanmamış + istenmemiş');
  assert.equal(FI.otomatikIletilebilir(fatura(dogrulanmis), false, SIMDI), true, 'XML doğrulandı');
  assert.equal(FI.otomatikIletilebilir(fatura({ iletim: { durum: 'bekliyor', istendi: true } }), false, SIMDI), true, 'kullanıcı istedi');
  assert.equal(FI.otomatikIletilebilir(fatura({ iletim: { durum: 'hata' } }), false, SIMDI), true, 'önceki deneme hata: tekrar');
  assert.equal(FI.otomatikIletilebilir(fatura({ ...dogrulanmis, belge: { imzali: false, dogrulama: 'x', xmlBoyut: 1 } }), false, SIMDI), false, 'imza alanı yok');
  assert.equal(FI.otomatikIletilebilir(fatura({ ...dogrulanmis, iletim: { durum: 'gonderildi' } }), false, SIMDI), false, 'çift gönderim yok');
  assert.equal(FI.otomatikIletilebilir(fatura({ ...dogrulanmis, iletim: { durum: 'elle' } }), false, SIMDI), false);
  assert.equal(FI.otomatikIletilebilir(fatura({ ...dogrulanmis, iptal: true }), false, SIMDI), false);
  assert.equal(FI.otomatikIletilebilir(fatura({ ...dogrulanmis, ek: undefined }), false, SIMDI), false, 'dosya yok');
  assert.equal(FI.otomatikIletilebilir(fatura({ ...dogrulanmis, olusturma: '2026-11-01T00:00:00Z' }), false, SIMDI), false, '14 günden eski');
});

await test('OPT02-FATURA-02', 'Hepsiburada: canlı API + PDF olmadan otomatik iletim yok (sahte "gönderildi" yazılmaz)', async () => {
  const hb = (ek = {}) => fatura({ kanal: 'hepsiburada', kayit: 'hepsiburada-1', belge: { imzali: true, dogrulama: 'tam', xmlBoyut: 10 }, ...ek });
  assert.equal(FI.otomatikIletilebilir(hb(), false, SIMDI), false, 'API bağlı değil');
  assert.equal(FI.otomatikIletilebilir(hb(), true, SIMDI), true, 'API + PDF');
  assert.equal(FI.otomatikIletilebilir(hb({ ek: { ad: 'f.jpg', tur: 'image/jpeg', boyut: 10 } }), true, SIMDI), false, 'PDF değil');
});

await test('OPT02-FATURA-03', 'Panelden iletim isteği kalıcıdır (istendi); zamanlayıcı ve sayfa aynı kapıyı kullanır', async () => {
  const { kayit } = await FD.faturaKaydet({ kanal: 'web', kayit: 'AL-OPT-1', siparisNo: 'AL-OPT-1', no: 'GIB2026000000777', tarih: '2026-12-06', alici: 'Test', matrah: 1000, kdv: 200, toplam: 1200 });
  const aday = { kanal: 'web', kayit: 'AL-OPT-1', siparisNo: 'AL-OPT-1', web: { musteri: {} } };
  const iletim = await FI.faturaIlet(aday, kayit, { veri: Buffer.from('%PDF-1.4'), tur: 'application/pdf', ad: 'f.pdf' }, 'http://127.0.0.1', false, true);
  assert.equal(iletim.durum, 'bekliyor', 'e-postası olmayan web müşterisi: elle iletim');
  assert.equal(iletim.istendi, true);
  const kayitli = (await FD.finansOku()).faturalar.find((x) => x.id === kayit.id);
  assert.equal(kayitli.iletim.istendi, true);
  assert.equal(disIstekler.length, 0, 'dış ağ isteği olmamalı');
  assert.match(oku('src/lib/otomasyon.ts'), /otomatikIletilebilir\(x, hbOtomatik\)/);
  const sayfa = oku('src/pages/yonetim/finans/faturalar.astro');
  assert.match(sayfa, /faturaIlet\(a, k, ek, Astro\.url\.origin, zorla, true\)/, 'panel iletimleri kullanıcı isteği');
  assert.match(sayfa, /profil: b\.profil, xml, zip, arsivle: true/, 'GİB dosyası arşiv olarak işlenir');
  assert.equal(FI.otomatikIletilebilir(fatura({ belge: { imzali: true, dogrulama: 'tam', xmlBoyut: 10 }, otomatikIletimKapali: true }), false, SIMDI), false, 'arşiv yüklemesi müşteri iletimini tetiklemez');
});

await test('OPT02-STOK-01', 'Stok değişince kanallara anında (arka planda) gönderim: Excel toplu ve alış faturası mal girişi dahil; kilitli senkron, 5 dk yedek', async () => {
  for (const d of ['src/pages/yonetim/urunler/toplu.astro', 'src/pages/yonetim/finans/alis.astro', 'src/pages/yonetim/fiyatlar.astro', 'src/pages/yonetim/urunler/index.astro', 'src/pages/yonetim/urunler/[id].astro']) {
    assert.match(oku(d), /stokDegisimiKuyrugaAl\(/, d);
  }
  const s = oku('src/lib/pazaryeriSenkron.ts');
  assert.match(s, /arkaPlanda\(bildirimSenkronTetikle\(\), sebep\)/);
  assert.match(s, /pazaryeri_senkron_kilidi_birak/, 'eşzamanlı iki senkron aynı stoğu iki kez uygulamaz (veritabanı kilidi)');
});

await test('OPT02-HAZIRLIK-01', 'Bugün gidecekleri tek dokunuşla seç (yalnız işaretler) + toplu etiket; barkodla paketleme teslim/kargoda işaretlemez', async () => {
  const h = oku('src/pages/yonetim/siparisler/hazirlik.astro');
  assert.match(h, /data-hz-bugun disabled=\{!bugunSayisi\}/);
  assert.match(h, /data-hz-bugun-gidecek=\{bugunGidecek\(s\) \? '1' : undefined\}/);
  assert.match(h, /formaction="\/yonetim\/siparisler\/hazirlik\/etiketler"/);
  const p = oku('src/pages/yonetim/siparisler/hazirlik/paketle.astro');
  assert.ok(!/durum: '(kargoda|teslim-edildi)'/.test(p), 'paketleme kargoda/teslim yazmamalı');
  assert.match(p, /islem: 'paketlendi'/);
});

await test('OPT02-ALIS-01', 'Tedarikçi kodu hafızası: yalnız aynı tedarikçinin onaylı faturalarından; çelişkili kodda öneri yok; ad yedeği', async () => {
  const T1 = '11111111-1111-4111-8111-111111111111', T2 = '22222222-2222-4222-8222-222222222222';
  const kal = (urunId, kod, ad = 'Tencere 24 cm') => ({ urunId, kod, ad, adet: 1, birimNet: 100, kdvOrani: 20, kdv: 20, toplamNet: 100 });
  const fat = (tedarikciId, durum, kalemler) => ({ id: crypto.randomUUID(), tedarikciId, durum, kalemler });
  const f = { alisFaturalari: [fat(T1, 'onayli', [kal('u1', 'TD-24')]), fat(T1, 'taslak', [kal('u9', 'TD-99')]), fat(T2, 'onayli', [kal('u2', 'TD-30')])] };
  assert.equal(OM.tedarikciEslesmesi(f, T1, { ad: 'farklı ad', kod: 'td-24' }), 'u1', 'kod büyük/küçük harf duyarsız');
  assert.equal(OM.tedarikciEslesmesi(f, T1, { ad: 'x', kod: 'TD-99' }), undefined, 'taslak fatura hafıza değildir');
  assert.equal(OM.tedarikciEslesmesi(f, T1, { ad: 'x', kod: 'TD-30' }), undefined, 'başka tedarikçinin kodu kullanılmaz');
  assert.equal(OM.tedarikciEslesmesi(f, T1, { ad: '  tencere   24 CM ' }), 'u1', 'kod yoksa birebir ad');
  f.alisFaturalari.push(fat(T1, 'onayli', [kal('u3', 'TD-24')]));
  assert.equal(OM.tedarikciEslesmesi(f, T1, { ad: 'x', kod: 'TD-24' }), undefined, 'aynı kod iki ürüne bağlandıysa öneri yok');
  // Kod faturada saklanır ve düzenlemede korunur
  assert.ok(F.AlisKalemiSema.parse({ ad: 'A', kod: 'TD-24', adet: 1, birimNet: 1, kdvOrani: 20, kdv: 0, toplamNet: 1 }).kod === 'TD-24');
  const a = oku('src/pages/yonetim/finans/alis.astro');
  assert.match(a, /name=\{'k_kod_' \+ i\}/);
  assert.match(a, /tedarikciEslesmesi\(gecmis, t\.id, k\)/);
});

await test('OPT02-GUNLUK-01', 'Günlük komisyon ve kargo faturası kontrolü kotalı; otomasyon ürün desisini değiştirmez', async () => {
  const o = oku('src/lib/otomasyon.ts');
  assert.match(o, /trendyolKargoFaturalariniCek\(\{ enFazla: 3, sureMs: Math\.min\(15_000/);
  assert.match(o, /eskiMi\(tyKom, 24 \* 3600_000\)/, 'TY komisyonu günde bir');
  assert.match(o, /hbKomisyonlariniGuncelle\(Math\.min\(20_000/);
  for (const d of ['src/lib/otomasyon.ts', 'src/lib/tyKargoFatura.ts', 'src/lib/hepsiburadaKomisyon.ts']) {
    assert.ok(!/hbUrunler\[[^\]]+\]\.desi\s*=/.test(oku(d)), `${d}: ürün desisi yazılmamalı`);
  }
});

await test('STAB01-OTO-FATURA-01', 'Otomatik fatura iletimi varsayılan olarak KAPALI kalır; eski faturaYenidenDene=true kaydı onu kendiliğinden açmaz', async () => {
  const P = await yukle('/src/lib/pazaryeri.ts');
  assert.equal(P.EnvanterAyarSema.parse({}).otomasyon.otomatikFaturaIlet, false, 'yeni kurulumda varsayılan kapalı');
  assert.equal(
    P.EnvanterAyarSema.parse({ otomasyon: { faturaYenidenDene: true } }).otomasyon.otomatikFaturaIlet,
    false,
    'canlı veritabanındaki eski faturaYenidenDene=true alanı otomatik iletimi kendiliğinden açmamalı',
  );
  assert.equal(
    P.EnvanterAyarSema.parse({ otomasyon: { otomatikFaturaIlet: true } }).otomasyon.otomatikFaturaIlet,
    true,
    'yalnız açıkça aktif edildiğinde true olmalı',
  );
  assert.match(oku('src/lib/otomasyon.ts'), /ot\.otomatikFaturaIlet\b/);
  assert.match(oku('src/pages/yonetim/finans/faturalar.astro'), /otomasyon\.otomatikFaturaIlet\b/);
  assert.doesNotMatch(oku('src/lib/otomasyon.ts'), /ot\.faturaYenidenDene\b/);
  assert.doesNotMatch(oku('src/pages/yonetim/finans/faturalar.astro'), /otomasyon\.faturaYenidenDene\b/);
});

await test('OPT02-TASLAK-01', 'Faturalar GET isteği salt okunur; taslak arka planda veya açık GİB aktarımı isteğinde hazırlanır', () => {
  const sayfa = oku('src/pages/yonetim/finans/faturalar.astro');
  assert.doesNotMatch(sayfa, /Astro\.request\.method\s*===\s*'GET'/);
  assert.doesNotMatch(sayfa, /(?:uygun-taslaklari-onayla|taslak-onayla)/);
  assert.match(sayfa, /if \(eylem === 'gib-baslat'\)[\s\S]*?faturaTaslakPlani\(a, simdi\)[\s\S]*?faturaTaslaklariniOtoOnayla\(/);
  assert.match(oku('src/lib/otomasyon.ts'), /faturaAdaylari\(f, web, py, ayar, simdi\)\.filter\(\(a\) => otoOnayaUygun\(a, simdi\)\)/);
});

await bitir('opt02-otomasyon-guvenli');
