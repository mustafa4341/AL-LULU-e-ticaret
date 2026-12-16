/**
 * Paket B kabul testleri (PB-01 .. PB-06):
 * - PB-01: Barkodlu paketleme ses aç/kapa, yanlış barkodda beklenen ürün adı ve görseli sözleşmesi
 * - PB-02: Birleşik ürün çalışma alanı 8 boyutlu bağlamsal merkez (mevcut 6 form sekmesi korunur)
 * - PB-03: GİB 5 aşamalı zaman çizelgesi (kabul ≠ doğrulandı; ek manuel onay yok; canlı eklenti uydurulmaz)
 * - PB-04: İş Merkezi görev tekilleştirme ve finansal/operasyonel etki + erteleme alanı
 * - PB-05: Sipariş → hakediş ve banka mutabakatı bağlamsal köprüsü (YALNIZ okur)
 * - PB-06: Sanal set darboğaz bileşeni ve fiziksel/ayrılan/güvenlik/satılabilir ayrımı
 * Dış ağa çıkmaz, kayıt yazmaz. Çalıştırma: node tests/opt/paket-b-kabul.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, yukle, assert, KOK } from '../qa04/_ortam.mjs';

const FA = await yukle('/src/lib/faturaAsama.ts');
const PI = await yukle('/src/lib/panelIsleri.ts');
const SH = await yukle('/src/lib/siparisHakedis.ts');
const SS = await yukle('/src/lib/setStok.ts');
const F = await yukle('/src/lib/finans.ts');
const P = await yukle('/src/lib/pazaryeri.ts');
const { BOS_URUN } = await yukle('/src/lib/yonetimUrun.ts');

await test('PB-01', 'Paketleme ekranı ses aç/kapa, beklenen ürün görsel kutusu ve etiket/tekrar baskı bağlantısı içerir', () => {
  const kaynak = fs.readFileSync(path.join(KOK, 'src/pages/yonetim/siparisler/hazirlik/paketle.astro'), 'utf8');
  assert.ok(kaynak.includes('data-pk-ses'), 'Ses aç/kapa düğmesi bulunmalı');
  assert.ok(kaynak.includes('data-pk-beklenen'), 'Yanlış barkodda beklenen ürün kartı bulunmalı');
  assert.ok(kaynak.includes('allulu_pk_ses'), 'Ses tercihi localStorage anahtarı korunmalı');
  assert.ok(kaynak.includes('/yonetim/siparisler/hazirlik/etiketler'), 'Güvenli etiket / tekrar baskı bağlantısı olmalı');
});

await test('PB-02', 'Birleşik ürün çalışma alanı 8 boyutu sunar ve 6 düzenleme sekmesini korur', () => {
  const kaynak = fs.readFileSync(path.join(KOK, 'src/pages/yonetim/urunler/[id].astro'), 'utf8');
  for (const sekme of ['genel', 'fiyatlandirma', 'stok', 'ilanlar', 'satislar', 'alislar', 'rekabet', 'gecmis']) {
    assert.ok(kaynak.includes(`data-hub-sekme="${sekme}"`), `Eksik çalışma alanı boyutu: ${sekme}`);
  }
  // 16.12.2026 (liste 4.4): görünen adlar sadeleşti (ör. "Temel bilgiler", "SEO ve gelişmiş"); korunması gereken, 6 sekmenin kimliği
  const secenekler = kaynak.match(/<Sekmeler secenekler=\{(\[\[.*?\]\])\}/)?.[1] ?? '';
  for (const id of ['genel', 'fiyat', 'fotograf', 'satis', 'detay', 'gelismis']) assert.ok(secenekler.includes(`["${id}", `), 'Mevcut 6 form sekmesi korunmalı: ' + id);
});

await test('PB-03', 'GİB zaman çizelgesi 5 aşamayı ayırır; kanal kabulü ile pakette doğrulama farklıdır ve eklenti durumu uydurulmaz', () => {
  const baz = {
    kanal: 'trendyol',
    tarih: '2026-12-10T10:00:00Z',
    taslak: { durum: 'onayli', ozet: 'abc', kontroller: [] },
  };
  const kabulEdildi = FA.faturaZamanCizelgesi({
    ...baz,
    fatura: {
      id: '11111111-1111-4111-8111-111111111111', kanal: 'trendyol', kayit: 'trendyol-1', siparisNo: '1',
      no: 'GIB2026000000001', tarih: '2026-12-10', alici: 'Test', matrah: 100000, kdv: 20000, toplam: 120000,
      olusturma: '2026-12-10T11:00:00Z', iptal: false, iadeIslemleri: [], duzeltmeler: [],
      ek: { ad: 'f.pdf', tur: 'application/pdf', boyut: 1000, tarih: '2026-12-10T11:05:00Z' },
      iletim: { durum: 'gonderildi', sonuc: 'kabul', tarih: '2026-12-10T11:06:00Z' },
    },
  });
  assert.equal(kabulEdildi.length, 5);
  assert.equal(kabulEdildi[2].durum, 'tamam');
  assert.equal(kabulEdildi[3].durum, 'tamam');
  assert.equal(kabulEdildi[4].durum, 'aktif', 'Kanal kabul ettiyse pakette doğrulama henüz tamam sayılmamalı');

  const pakette = FA.faturaZamanCizelgesi({
    ...baz,
    fatura: {
      id: '11111111-1111-4111-8111-111111111111', kanal: 'trendyol', kayit: 'trendyol-1', siparisNo: '1',
      no: 'GIB2026000000001', tarih: '2026-12-10', alici: 'Test', matrah: 100000, kdv: 20000, toplam: 120000,
      olusturma: '2026-12-10T11:00:00Z', iptal: false, iadeIslemleri: [], duzeltmeler: [],
      ek: { ad: 'f.pdf', tur: 'application/pdf', boyut: 1000, tarih: '2026-12-10T11:05:00Z' },
      iletim: { durum: 'gonderildi', sonuc: 'kanal', tarih: '2026-12-10T11:10:00Z' },
    },
  });
  assert.equal(pakette[4].durum, 'tamam', 'Pakette doğrulandıysa 5. adım tamam olmalı');

  const kaynak = fs.readFileSync(path.join(KOK, 'src/pages/yonetim/finans/faturalar.astro'), 'utf8');
  assert.ok(kaynak.includes("surum ? 'bagli' : olculemez ? 'olculemedi' : 'yok'") &&
    kaynak.includes('Bağlantı yok · eklenti algılanmadı') && kaynak.includes('Ölçülemedi ·'), 'Ölçülemeyen eklenti aktif gösterilmemeli');
});

await test('PB-04', 'İş Merkezi mükerrer görevleri tekilleştirir (yüksek önceliği korur) ve etki bilgisi üretir', () => {
  const tek = PI.gorevleriTekillestir([
    { kimlik: 'stok:ty:/yonetim/fiyatlar:yanlis', ad: 'Yanlış stok', url: '/yonetim/fiyatlar', ton: 'turuncu', grup: 'stok' },
    { kimlik: 'stok:ty:/yonetim/fiyatlar:yanlis', ad: 'Yanlış stok', url: '/yonetim/fiyatlar', ton: 'kirmizi', grup: 'stok' },
    { kimlik: 'kargo:web:/yonetim/siparisler:acil', ad: 'Acil kargo', url: '/yonetim/siparisler', ton: 'kirmizi', grup: 'kargo' },
  ]);
  assert.equal(tek.length, 2);
  assert.equal(tek.find((x) => x.kimlik.startsWith('stok')).ton, 'kirmizi', 'Çakışmada kritik olan korunmalı');
  assert.equal(PI.isEtkisiBelirle({ grup: 'kargo', ton: 'kirmizi', sayi: 2, ad: 'X' }).kategori, 'sla');
  assert.equal(PI.isEtkisiBelirle({ grup: 'finans', ton: 'gri', sayi: '12.500 TL', ad: 'Hakediş' }).kategori, 'finans');
});

await test('PB-05', 'Sipariş → hakediş köprüsü ilgili dönem/kanal bağlantısını üretir ve ekstre+banka eşleşmesini okur', () => {
  const finans = F.FinansSema.parse({
    belgeler: [], giderler: [], olaylar: [],
    trendyol: [{ id: '11900000010', tarih: '2026-12-10', brut: 100000, indirim: 0, iade: 0, komisyon: 15000, hizmet: 0, kargo: 10000, diger: 0, banka: 75000 }],
    hepsiburada: [{ id: 'tp-1', tur: 'TotalPayment', durum: 'Paid', gelir: true, tutar: 120000, kdv: 0, net: 120000, fatura: 'ODM10001', odeme: '2026-12-12T10:00:00Z', faturaTarihi: '2026-12-12' }],
    tahsilatlar: [{ id: '22222222-2222-4222-8222-222222222222', kanal: 'hepsiburada', tarih: '2026-12-13', tutar: 120000, referans: 'EFT ODM10001', aciklama: 'HB', kaynak: 'elle', olusturma: '2026-12-13T10:00:00Z' }],
  });
  const ty = SH.siparisHakedisBaglantisi({ kanal: 'trendyol', tarih: '2026-12-10T09:00:00Z', siparisNo: '11900000010', finans, bugun: '2026-12-15' });
  assert.match(ty.bankaHref, /^\/yonetim\/finans\/hakedis\?kanal=trendyol&baslangic=2026-12-08&bitis=2026-12-15#odeme-eslesme$/);
  assert.equal(ty.ekstreHakedis, 75000);
  assert.equal(ty.durumAd, 'Ekstrede kesinleşti');

  const web = SH.siparisHakedisBaglantisi({ kanal: 'web', tarih: '2026-12-10T09:00:00Z', siparisNo: 'AL261210-0001', odemeOnayli: true, finans, bugun: '2026-12-15' });
  assert.match(web.bankaHref, /kanal=web.*#tahsilatlar$/);
});

await test('PB-06', 'Sanal set darboğaz analizi fiziksel, ayrılan, güvenlik ve satılabilir stoğu ayırarak sınırlayıcı bileşeni bulur', () => {
  const u1 = { ...structuredClone(BOS_URUN), id: 'tencere', marka: 'Fissler', kisaAd: 'Vitaquick 6 L', durum: 'yayinda', stok: 10 };
  const u2 = { ...structuredClone(BOS_URUN), id: 'buhar', marka: 'Fissler', kisaAd: 'Buhar Sepeti', durum: 'yayinda', stok: 5 };
  const ayar = P.bosAyarlar();
  ayar.urunKritik = { buhar: 3 };
  const setKaydi = { id: 'set-1', ad: 'Vitaquick Set', durum: 'yayinda', kalemler: [{ urunId: 'tencere', adet: 1 }, { urunId: 'buhar', adet: 2 }] };
  const digerSet = { id: 'set-2', ad: 'Büyük Set', durum: 'yayinda', kalemler: [{ urunId: 'buhar', adet: 1 }, { urunId: 'tencere', adet: 1 }] };
  const r = SS.setDarbogazAnalizi(setKaydi, new Map([['tencere', u1], ['buhar', u2]]), new Map([['buhar', 1]]), ayar, [setKaydi, digerSet]);

  assert.equal(r.satilabilirSet, 2, 'Buhar Sepeti: (5 fiziksel - 1 ayrılan) / 2 gerekli = 2 set');
  assert.equal(r.darbogazlar.length, 1);
  assert.equal(r.darbogazlar[0].urunId, 'buhar');
  assert.equal(r.darbogazlar[0].fizikselStok, 5);
  assert.equal(r.darbogazlar[0].ayrilanStok, 1);
  assert.equal(r.darbogazlar[0].guvenlikStogu, 3);
  assert.equal(r.darbogazlar[0].satilabilirStok, 4);
  assert.deepEqual(r.ortakSetler, ['Büyük Set']);
});

await bitir('Paket B Kabul');
